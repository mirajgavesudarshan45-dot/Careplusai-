import {
  CATEGORY_LABELS,
  COMPLAINT_STATUSES,
  ISSUE_CATEGORIES,
  PRIORITY_BAND_LABELS,
  PRIORITY_BANDS,
  STATUS_LABELS,
} from '../src/shared/types.ts';
import type {
  AnalyticsSummary,
  ComplaintStatus,
  DataScope,
  IssueCategory,
  PriorityBand,
} from '../src/shared/types.ts';
import { escapeCsvCell } from '../src/shared/validation.ts';
import type { AppDb } from './db.ts';

function scopeWhereClause(scope: DataScope, alias = 'c'): string {
  if (scope === 'live') return `${alias}.is_demo = 0`;
  if (scope === 'demo') return `${alias}.is_demo = 1`;
  return '1 = 1';
}

export function computeAnalytics(db: AppDb, scope: DataScope): AnalyticsSummary {
  const where = scopeWhereClause(scope, 'c');

  const totalsRow = db
    .prepare(
      `SELECT
        SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END) AS live_total,
        SUM(CASE WHEN is_demo = 1 THEN 1 ELSE 0 END) AS demo_total
      FROM complaints`,
    )
    .get() as { live_total: number | null; demo_total: number | null };

  const rows = db
    .prepare(
      `SELECT
        c.id, c.category, c.status, c.priority_band, c.priority_score,
        c.ai_predicted_category, c.ai_manually_corrected,
        c.recurrence_count, c.duplicate_count, c.department_id,
        c.created_at, c.acknowledged_at, c.resolved_at, c.verified_closed_at,
        l.ward_zone, l.approx_latitude, l.approx_longitude
      FROM complaints c
      JOIN locations l ON l.id = c.location_id
      WHERE ${where}`,
    )
    .all() as Array<{
      id: string;
      category: IssueCategory;
      status: ComplaintStatus;
      priority_band: PriorityBand;
      priority_score: number;
      ai_predicted_category: string | null;
      ai_manually_corrected: number;
      recurrence_count: number;
      duplicate_count: number;
      department_id: string | null;
      created_at: string;
      acknowledged_at: string | null;
      resolved_at: string | null;
      verified_closed_at: string | null;
      ward_zone: string;
      approx_latitude: number;
      approx_longitude: number;
    }>;

  const openStatuses = new Set<ComplaintStatus>([
    'submitted',
    'under_review',
    'assigned',
    'in_progress',
    'pending_verification',
  ]);
  const closedStatuses = new Set<ComplaintStatus>(['resolved', 'verified_closed']);

  const statusCounts = new Map<ComplaintStatus, number>();
  const categoryCounts = new Map<IssueCategory, { count: number; open: number }>();
  const priorityCounts = new Map<PriorityBand, number>();

  for (const s of COMPLAINT_STATUSES) statusCounts.set(s, 0);
  for (const c of ISSUE_CATEGORIES) categoryCounts.set(c, { count: 0, open: 0 });
  for (const p of PRIORITY_BANDS) priorityCounts.set(p, 0);

  let priorityHighOrUrgent = 0;
  let openTotal = 0;
  let ackHoursSum = 0;
  let ackHoursCount = 0;
  let resolveHoursSum = 0;
  let resolveHoursCount = 0;
  let resolvedOrClosedCount = 0;
  let verifiedClosedCount = 0;
  let repeatCount = 0;
  let duplicateLinkedCount = 0;
  let aiAnalyzedCount = 0;
  let aiCorrectedCount = 0;

  const wardMap = new Map<
    string,
    {
      total: number;
      open: number;
      highPriority: number;
      categories: Map<IssueCategory, number>;
      latSum: number;
      lngSum: number;
    }
  >();

  for (const row of rows) {
    statusCounts.set(row.status, (statusCounts.get(row.status) ?? 0) + 1);
    const catEntry = categoryCounts.get(row.category) ?? { count: 0, open: 0 };
    catEntry.count += 1;
    if (openStatuses.has(row.status)) {
      catEntry.open += 1;
      openTotal += 1;
      if (row.priority_band === 'high' || row.priority_band === 'urgent') {
        priorityHighOrUrgent += 1;
      }
    }
    categoryCounts.set(row.category, catEntry);
    priorityCounts.set(row.priority_band, (priorityCounts.get(row.priority_band) ?? 0) + 1);

    const createdMs = Date.parse(row.created_at);
    if (row.acknowledged_at && Number.isFinite(createdMs)) {
      const diff = (Date.parse(row.acknowledged_at) - createdMs) / 3600000;
      if (diff >= 0 && Number.isFinite(diff)) {
        ackHoursSum += diff;
        ackHoursCount += 1;
      }
    }
    if (row.resolved_at && Number.isFinite(createdMs)) {
      const diff = (Date.parse(row.resolved_at) - createdMs) / 3600000;
      if (diff >= 0 && Number.isFinite(diff)) {
        resolveHoursSum += diff;
        resolveHoursCount += 1;
      }
    }
    if (closedStatuses.has(row.status)) {
      resolvedOrClosedCount += 1;
    }
    if (row.status === 'verified_closed') {
      verifiedClosedCount += 1;
    }
    if (row.recurrence_count > 0) {
      repeatCount += 1;
    }
    if (row.status === 'duplicate_merged' || row.duplicate_count > 0) {
      duplicateLinkedCount += 1;
    }
    if (row.ai_predicted_category) {
      aiAnalyzedCount += 1;
      if (row.ai_manually_corrected === 1) aiCorrectedCount += 1;
    }

    const ward = wardMap.get(row.ward_zone) ?? {
      total: 0,
      open: 0,
      highPriority: 0,
      categories: new Map<IssueCategory, number>(),
      latSum: 0,
      lngSum: 0,
    };
    ward.total += 1;
    if (openStatuses.has(row.status)) ward.open += 1;
    if (row.priority_band === 'high' || row.priority_band === 'urgent') ward.highPriority += 1;
    ward.categories.set(row.category, (ward.categories.get(row.category) ?? 0) + 1);
    ward.latSum += row.approx_latitude;
    ward.lngSum += row.approx_longitude;
    wardMap.set(row.ward_zone, ward);
  }

  // Flagged duplicate count for accurate duplicate frequency.
  const flaggedDupRow = db
    .prepare(
      `SELECT COUNT(DISTINCT dr.duplicate_complaint_id) AS cnt
       FROM duplicate_relationships dr
       JOIN complaints c ON c.id = dr.duplicate_complaint_id
       WHERE ${where} AND dr.status IN ('flagged', 'confirmed_merged')`,
    )
    .get() as { cnt: number };
  const duplicateReports = Math.max(flaggedDupRow.cnt, statusCounts.get('duplicate_merged') ?? 0);

  const feedbackRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt, AVG(f.rating) AS avg_rating
       FROM feedback f
       JOIN complaints c ON c.id = f.complaint_id
       WHERE ${where}`,
    )
    .get() as { cnt: number; avg_rating: number | null };

  // Build 14-day daily submission vs resolution trend.
  const dayBuckets = new Map<string, { submitted: number; resolved: number }>();
  const now = new Date();
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    dayBuckets.set(d.toISOString().slice(0, 10), { submitted: 0, resolved: 0 });
  }
  for (const row of rows) {
    const subDay = row.created_at.slice(0, 10);
    const bucket = dayBuckets.get(subDay);
    if (bucket) bucket.submitted += 1;
    if (row.resolved_at) {
      const resDay = row.resolved_at.slice(0, 10);
      const rBucket = dayBuckets.get(resDay);
      if (rBucket) rBucket.resolved += 1;
    }
  }
  const dailyTrend = Array.from(dayBuckets.entries()).map(([date, val]) => ({
    date,
    submitted: val.submitted,
    resolved: val.resolved,
  }));

  const wardHotspots = Array.from(wardMap.entries())
    .map(([wardZone, info]) => {
      let topCategory: IssueCategory = 'pothole_road';
      let topCount = -1;
      for (const [cat, cnt] of info.categories.entries()) {
        if (cnt > topCount) {
          topCount = cnt;
          topCategory = cat;
        }
      }
      return {
        wardZone,
        total: info.total,
        open: info.open,
        highPriority: info.highPriority,
        topCategory,
        centerLat: Math.round((info.latSum / info.total) * 10000) / 10000,
        centerLng: Math.round((info.lngSum / info.total) * 10000) / 10000,
      };
    })
    .sort((a, b) => b.open - a.open || b.total - a.total);

  const deptRows = db
    .prepare('SELECT id, name FROM departments WHERE is_active = 1 ORDER BY name ASC')
    .all() as Array<{ id: string; name: string }>;

  const departmentWorkload = deptRows.map((dept) => {
    const deptComplaints = rows.filter((r) => r.department_id === dept.id);
    const assignedOpen = deptComplaints.filter((r) => openStatuses.has(r.status)).length;
    const resolved = deptComplaints.filter((r) => closedStatuses.has(r.status)).length;
    let sum = 0;
    let cnt = 0;
    for (const r of deptComplaints) {
      if (r.resolved_at) {
        const diff = (Date.parse(r.resolved_at) - Date.parse(r.created_at)) / 3600000;
        if (diff >= 0 && Number.isFinite(diff)) {
          sum += diff;
          cnt += 1;
        }
      }
    }
    return {
      departmentId: dept.id,
      name: dept.name,
      assignedOpen,
      resolved,
      avgResolveHours: cnt > 0 ? round1(sum / cnt) : null,
    };
  });

  const total = rows.length;
  void duplicateLinkedCount;

  return {
    scope,
    counts: {
      total,
      newReports: statusCounts.get('submitted') ?? 0,
      underReview: statusCounts.get('under_review') ?? 0,
      assigned: statusCounts.get('assigned') ?? 0,
      inProgress: statusCounts.get('in_progress') ?? 0,
      pendingVerification: statusCounts.get('pending_verification') ?? 0,
      resolved: statusCounts.get('resolved') ?? 0,
      verifiedClosed: verifiedClosedCount,
      rejected: statusCounts.get('rejected') ?? 0,
      duplicateMerged: statusCounts.get('duplicate_merged') ?? 0,
      priorityHighOrUrgent,
      openTotal,
      liveTotalAllTime: totalsRow.live_total ?? 0,
      demoTotalAllTime: totalsRow.demo_total ?? 0,
    },
    pilotMetrics: {
      avgAckHours: ackHoursCount > 0 ? round1(ackHoursSum / ackHoursCount) : null,
      avgResolveHours: resolveHoursCount > 0 ? round1(resolveHoursSum / resolveHoursCount) : null,
      verifiedClosureRate:
        resolvedOrClosedCount > 0 ? round1((verifiedClosedCount / resolvedOrClosedCount) * 100) : null,
      duplicateFrequencyRate: total > 0 ? round1((duplicateReports / total) * 100) : null,
      repeatIssueRate: total > 0 ? round1((repeatCount / total) * 100) : null,
      avgSatisfactionRating:
        feedbackRow.cnt > 0 && feedbackRow.avg_rating !== null
          ? round1(feedbackRow.avg_rating)
          : null,
      feedbackCount: feedbackRow.cnt,
      aiCorrectionRate: aiAnalyzedCount > 0 ? round1((aiCorrectedCount / aiAnalyzedCount) * 100) : null,
      aiAnalyzedCount,
    },
    byCategory: ISSUE_CATEGORIES.map((category) => ({
      category,
      label: CATEGORY_LABELS[category],
      count: categoryCounts.get(category)?.count ?? 0,
      openCount: categoryCounts.get(category)?.open ?? 0,
    })).sort((a, b) => b.count - a.count),
    byStatus: COMPLAINT_STATUSES.map((status) => ({
      status,
      label: STATUS_LABELS[status],
      count: statusCounts.get(status) ?? 0,
    })),
    byPriority: PRIORITY_BANDS.map((band) => ({
      band,
      label: PRIORITY_BAND_LABELS[band],
      count: priorityCounts.get(band) ?? 0,
    })),
    dailyTrend,
    wardHotspots,
    departmentWorkload,
  };
}

export function exportComplaintsToCsv(db: AppDb, scope: DataScope): string {
  const where = scopeWhereClause(scope, 'c');
  const rows = db
    .prepare(
      `SELECT
        c.ref_code, c.is_demo, c.title, c.category, c.status, c.severity,
        c.public_safety_risk, c.priority_score, c.priority_band,
        c.ai_predicted_category, c.ai_confidence, c.ai_manually_corrected,
        c.original_language, l.ward_zone, l.address, l.approx_latitude, l.approx_longitude,
        l.location_context, d.name AS department_name,
        c.created_at, c.acknowledged_at, c.resolved_at, c.verified_closed_at,
        f.rating AS feedback_rating, f.outcome_verified
      FROM complaints c
      JOIN locations l ON l.id = c.location_id
      LEFT JOIN departments d ON d.id = c.department_id
      LEFT JOIN feedback f ON f.complaint_id = c.id
      WHERE ${where}
      ORDER BY c.created_at DESC`,
    )
    .all() as Array<Record<string, unknown>>;

  const headers = [
    'ref_code',
    'record_type',
    'title',
    'category',
    'status',
    'severity',
    'public_safety_risk',
    'priority_score',
    'priority_band',
    'ai_predicted_category',
    'ai_confidence',
    'ai_manually_corrected',
    'original_language',
    'ward_zone',
    'address',
    'approx_latitude',
    'approx_longitude',
    'location_context',
    'department',
    'created_at',
    'acknowledged_at',
    'resolved_at',
    'verified_closed_at',
    'feedback_rating',
    'outcome_verified',
  ];

  const lines = [headers.join(',')];
  for (const row of rows) {
    const values = [
      row.ref_code,
      row.is_demo === 1 ? 'sample_pilot' : 'live',
      row.title,
      row.category,
      row.status,
      row.severity,
      row.public_safety_risk,
      row.priority_score,
      row.priority_band,
      row.ai_predicted_category ?? '',
      row.ai_confidence ?? '',
      row.ai_manually_corrected === 1 ? 'yes' : 'no',
      row.original_language,
      row.ward_zone,
      row.address,
      row.approx_latitude,
      row.approx_longitude,
      row.location_context,
      row.department_name ?? '',
      row.created_at,
      row.acknowledged_at ?? '',
      row.resolved_at ?? '',
      row.verified_closed_at ?? '',
      row.feedback_rating ?? '',
      row.outcome_verified === 1 ? 'yes' : row.outcome_verified === 0 ? 'no' : '',
    ];
    lines.push(values.map(escapeCsvCell).join(','));
  }

  return lines.join('\r\n');
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
