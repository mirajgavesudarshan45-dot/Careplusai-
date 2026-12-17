import { calculatePriority } from '../src/shared/priorityEngine.ts';
import type {
  AssignmentRecord,
  AuditLogEntry,
  ComplaintImage,
  ComplaintRecord,
  ComplaintStatus,
  Department,
  DuplicatePair,
  FeedbackRecord,
  ImageRole,
  IssueCategory,
  LocationContext,
  NotificationItem,
  PriorityBand,
  PriorityBreakdown,
  PublicComplaintPin,
  SafetyRisk,
  Severity,
  StatusHistoryEntry,
  UserPublic,
  UserRole,
} from '../src/shared/types.ts';
import { ALLOWED_SAMPLE_ASSET_URLS } from './config.ts';
import type { AppDb } from './db.ts';

export interface DbUserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  phone: string | null;
  role: UserRole;
  department_id: string | null;
  department_name?: string | null;
  zone: string | null;
  preferred_language: string;
  default_share_exact_publicly: number;
  email_notifications: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export function mapUserPublic(row: DbUserRow): UserPublic {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone ?? null,
    role: row.role,
    departmentId: row.department_id ?? null,
    departmentName: row.department_name ?? null,
    zone: row.zone ?? null,
    preferredLanguage: row.preferred_language,
    defaultShareExactPublicly: row.default_share_exact_publicly === 1,
    emailNotifications: row.email_notifications === 1,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
  };
}

export function mapDepartment(row: Record<string, unknown>): Department {
  let categories: IssueCategory[] = [];
  try {
    const parsed = JSON.parse(String(row.default_categories_json || '[]'));
    if (Array.isArray(parsed)) categories = parsed as IssueCategory[];
  } catch {
    categories = [];
  }
  return {
    id: String(row.id),
    name: String(row.name),
    code: String(row.code),
    description: String(row.description),
    defaultCategories: categories,
    contactEmail: row.contact_email ? String(row.contact_email) : null,
    slaAckHours: Number(row.sla_ack_hours),
    slaResolveHours: Number(row.sla_resolve_hours),
    isActive: Number(row.is_active) === 1,
    createdAt: String(row.created_at),
  };
}

export function safeParsePriority(
  json: unknown,
  fallback: {
    category: IssueCategory;
    severity: Severity;
    safetyRisk: SafetyRisk;
    locationContext: LocationContext;
    recurrenceCount: number;
    duplicateCount: number;
    hoursPending: number;
  },
): PriorityBreakdown {
  try {
    const parsed = JSON.parse(String(json)) as PriorityBreakdown;
    if (parsed && typeof parsed.score === 'number' && Array.isArray(parsed.factors)) {
      return parsed;
    }
  } catch {
    // recompute below
  }
  return calculatePriority({
    category: fallback.category,
    severity: fallback.severity,
    safetyRisk: fallback.safetyRisk,
    locationContext: fallback.locationContext,
    nearbySameCategoryCount: fallback.recurrenceCount,
    duplicateCount: fallback.duplicateCount,
    hoursPending: fallback.hoursPending,
  });
}

export interface ViewerContext {
  user: DbUserRow | null;
  includeReporterPii?: boolean;
  includeInternalNotes?: boolean;
  includeExactLocation?: boolean;
}

export const COMPLAINT_SELECT_SQL = `
  SELECT
    c.*,
    l.latitude AS loc_latitude,
    l.longitude AS loc_longitude,
    l.approx_latitude AS loc_approx_latitude,
    l.approx_longitude AS loc_approx_longitude,
    l.address AS loc_address,
    l.landmark AS loc_landmark,
    l.ward_zone AS loc_ward_zone,
    l.location_context AS loc_context,
    l.share_exact_publicly AS loc_share_exact,
    d.name AS dept_name,
    u_rep.full_name AS reporter_name,
    u_rep.email AS reporter_email,
    u_rep.phone AS reporter_phone,
    u_off.full_name AS officer_name,
    cm.ref_code AS merged_into_ref_code,
    (SELECT COUNT(*) FROM complaint_images ci WHERE ci.complaint_id = c.id) AS image_count
  FROM complaints c
  JOIN locations l ON l.id = c.location_id
  LEFT JOIN departments d ON d.id = c.department_id
  LEFT JOIN users u_rep ON u_rep.id = c.reporter_id
  LEFT JOIN users u_off ON u_off.id = c.assigned_officer_id
  LEFT JOIN complaints cm ON cm.id = c.merged_into_id
`;

export function mapComplaintSummary(
  row: Record<string, unknown>,
  viewer: ViewerContext,
): ComplaintRecord {
  const isOwner = Boolean(viewer.user && row.reporter_id && viewer.user.id === String(row.reporter_id));
  const isAdmin = viewer.user?.role === 'admin';
  const isAssignedOfficer = Boolean(
    viewer.user?.role === 'field_officer' &&
      row.assigned_officer_id &&
      viewer.user.id === String(row.assigned_officer_id),
  );
  const shareExact = Number(row.loc_share_exact) === 1;
  const allowExact = Boolean(
    viewer.includeExactLocation ?? (isAdmin || isOwner || isAssignedOfficer || shareExact),
  );
  const allowPii = Boolean(viewer.includeReporterPii ?? (isAdmin || isOwner));

  let missingInfo: string[] = [];
  try {
    const parsed = JSON.parse(String(row.ai_missing_info_json || '[]'));
    if (Array.isArray(parsed)) missingInfo = parsed.map(String);
  } catch {
    missingInfo = [];
  }

  const createdAt = String(row.created_at);
  const status = String(row.status) as ComplaintStatus;
  const category = String(row.category) as IssueCategory;
  const severity = String(row.severity) as Severity;
  const safetyRisk = String(row.public_safety_risk) as SafetyRisk;
  const locationContext = String(row.loc_context) as LocationContext;
  const recurrenceCount = Number(row.recurrence_count ?? 0);
  const duplicateCount = Number(row.duplicate_count ?? 0);
  const hoursPending = Math.max(0, (Date.now() - Date.parse(createdAt)) / 3600000);

  const priorityBreakdown = safeParsePriority(row.priority_breakdown_json, {
    category,
    severity,
    safetyRisk,
    locationContext,
    recurrenceCount,
    duplicateCount,
    hoursPending,
  });

  const isDemo = Number(row.is_demo) === 1;
  let reporter: ComplaintRecord['reporter'] = null;
  if (isDemo) {
    reporter = {
      id: null,
      fullName: String(row.demo_reporter_label || 'Sample Pilot Resident'),
      email: null,
      phone: null,
    };
  } else if (allowPii && row.reporter_name) {
    reporter = {
      id: row.reporter_id ? String(row.reporter_id) : null,
      fullName: String(row.reporter_name),
      email: row.reporter_email ? String(row.reporter_email) : null,
      phone: row.reporter_phone ? String(row.reporter_phone) : null,
    };
  } else if (isAssignedOfficer) {
    reporter = {
      id: null,
      fullName: 'Registered Citizen (Protected)',
      email: null,
      phone: null,
    };
  }

  const approxLat = Number(row.loc_approx_latitude);
  const approxLng = Number(row.loc_approx_longitude);

  return {
    id: String(row.id),
    refCode: String(row.ref_code),
    title: String(row.title),
    description: String(row.description),
    originalLanguage: String(row.original_language || 'en'),
    originalDescription: row.original_description ? String(row.original_description) : null,
    category,
    aiPredictedCategory: row.ai_predicted_category
      ? (String(row.ai_predicted_category) as IssueCategory)
      : null,
    aiConfidence:
      row.ai_confidence !== null && row.ai_confidence !== undefined
        ? Number(row.ai_confidence)
        : null,
    aiSummary: row.ai_summary ? String(row.ai_summary) : null,
    aiVisualEvidence: row.ai_visual_evidence ? String(row.ai_visual_evidence) : null,
    aiMissingInfo: missingInfo,
    aiManuallyCorrected: Number(row.ai_manually_corrected) === 1,
    aiModelUsed: row.ai_model_used ? String(row.ai_model_used) : null,
    severity,
    aiSuggestedSeverity: row.ai_suggested_severity
      ? (String(row.ai_suggested_severity) as Severity)
      : null,
    publicSafetyRisk: safetyRisk,
    priorityScore: Number(row.priority_score),
    priorityBand: String(row.priority_band) as PriorityBand,
    priorityBreakdown,
    priorityVerifiedByAdmin: Number(row.priority_verified_by_admin) === 1,
    status,
    mergedIntoId: row.merged_into_id ? String(row.merged_into_id) : null,
    mergedIntoRefCode: row.merged_into_ref_code ? String(row.merged_into_ref_code) : null,
    recurrenceCount,
    duplicateCount,
    isDemo,
    departmentId: row.department_id ? String(row.department_id) : null,
    departmentName: row.dept_name ? String(row.dept_name) : null,
    assignedOfficerId: row.assigned_officer_id ? String(row.assigned_officer_id) : null,
    assignedOfficerName: row.officer_name ? String(row.officer_name) : null,
    reporter,
    location: {
      id: String(row.location_id),
      latitude: allowExact ? Number(row.loc_latitude) : null,
      longitude: allowExact ? Number(row.loc_longitude) : null,
      approxLatitude: approxLat,
      approxLongitude: approxLng,
      address: allowExact ? String(row.loc_address) : `${String(row.loc_ward_zone)} (approximate area)`,
      landmark: allowExact && row.loc_landmark ? String(row.loc_landmark) : null,
      wardZone: String(row.loc_ward_zone),
      locationContext,
      shareExactPublicly: shareExact,
      isApproximateOnly: !allowExact,
    },
    imageCount: Number(row.image_count ?? 0),
    createdAt,
    updatedAt: String(row.updated_at),
    acknowledgedAt: row.acknowledged_at ? String(row.acknowledged_at) : null,
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    verifiedClosedAt: row.verified_closed_at ? String(row.verified_closed_at) : null,
    canEdit: Boolean((isOwner && status === 'submitted') || isAdmin),
    canGiveFeedback: Boolean(
      isOwner && !isDemo && (status === 'resolved' || status === 'verified_closed'),
    ),
  };
}

export function hydrateComplaintDetail(
  db: AppDb,
  row: Record<string, unknown>,
  viewer: ViewerContext,
): ComplaintRecord {
  const base = mapComplaintSummary(row, viewer);
  const isAdmin = viewer.user?.role === 'admin';
  const isAssignedOfficer = Boolean(
    viewer.user?.role === 'field_officer' &&
      base.assignedOfficerId &&
      viewer.user.id === base.assignedOfficerId,
  );
  const showInternal = Boolean(viewer.includeInternalNotes ?? (isAdmin || isAssignedOfficer));

  const imgRows = db
    .prepare(
      `SELECT id, complaint_id, role_type, storage_filename, original_name, mime_type, size_bytes, caption, is_sample_asset, created_at
       FROM complaint_images WHERE complaint_id = ? ORDER BY created_at ASC`,
    )
    .all(base.id) as Array<Record<string, unknown>>;

  const images: ComplaintImage[] = imgRows
    .map((img) => {
      const isSample = Number(img.is_sample_asset) === 1;
      const stored = String(img.storage_filename);
      const url = isSample
        ? ALLOWED_SAMPLE_ASSET_URLS.has(stored)
          ? stored
          : ''
        : `/api/uploads/${encodeURIComponent(stored)}?ref=${encodeURIComponent(base.refCode)}`;
      return {
        id: String(img.id),
        complaintId: String(img.complaint_id),
        roleType: String(img.role_type) as ImageRole,
        url,
        originalName: String(img.original_name),
        mimeType: String(img.mime_type),
        sizeBytes: Number(img.size_bytes),
        caption: img.caption ? String(img.caption) : null,
        isSampleAsset: isSample,
        createdAt: String(img.created_at),
      };
    })
    .filter((img) => img.url.length > 0);

  const histSql = showInternal
    ? `SELECT * FROM status_history WHERE complaint_id = ? ORDER BY created_at ASC`
    : `SELECT * FROM status_history WHERE complaint_id = ? AND is_internal = 0 ORDER BY created_at ASC`;
  const histRows = db.prepare(histSql).all(base.id) as Array<Record<string, unknown>>;
  const statusHistory: StatusHistoryEntry[] = histRows.map((h) => ({
    id: String(h.id),
    complaintId: String(h.complaint_id),
    fromStatus: h.from_status ? (String(h.from_status) as ComplaintStatus) : null,
    toStatus: String(h.to_status) as ComplaintStatus,
    changedByName:
      isAdmin || (viewer.user?.id && row.reporter_id && viewer.user.id === String(row.reporter_id)) || String(h.changed_by_role) !== 'citizen'
        ? String(h.changed_by_name)
        : base.isDemo
          ? String(h.changed_by_name)
          : 'Reporter',
    changedByRole: String(h.changed_by_role),
    note: h.note ? String(h.note) : null,
    isInternal: Number(h.is_internal) === 1,
    createdAt: String(h.created_at),
  }));

  const assignRows = db
    .prepare(
      `SELECT a.*, d.name AS dept_name, u_off.full_name AS officer_name, u_by.full_name AS by_name
       FROM assignments a
       JOIN departments d ON d.id = a.department_id
       LEFT JOIN users u_off ON u_off.id = a.officer_id
       LEFT JOIN users u_by ON u_by.id = a.assigned_by
       WHERE a.complaint_id = ?
       ORDER BY a.assigned_at DESC`,
    )
    .all(base.id) as Array<Record<string, unknown>>;
  const assignments: AssignmentRecord[] = assignRows.map((a) => ({
    id: String(a.id),
    complaintId: String(a.complaint_id),
    departmentId: String(a.department_id),
    departmentName: String(a.dept_name),
    officerId: a.officer_id ? String(a.officer_id) : null,
    officerName: a.officer_name ? String(a.officer_name) : null,
    assignedByName: a.by_name ? String(a.by_name) : 'Administrator',
    notes: showInternal && a.notes ? String(a.notes) : null,
    isActive: Number(a.is_active) === 1,
    assignedAt: String(a.assigned_at),
    completedAt: a.completed_at ? String(a.completed_at) : null,
  }));

  const fbRow = db
    .prepare('SELECT * FROM feedback WHERE complaint_id = ?')
    .get(base.id) as Record<string, unknown> | undefined;
  const feedback: FeedbackRecord | null = fbRow
    ? {
        id: String(fbRow.id),
        complaintId: String(fbRow.complaint_id),
        rating: Number(fbRow.rating),
        outcomeVerified: Number(fbRow.outcome_verified) === 1,
        comment: fbRow.comment ? String(fbRow.comment) : null,
        createdAt: String(fbRow.created_at),
      }
    : null;

  const dupRows = isAdmin
    ? (db
        .prepare(
          `SELECT dr.*,
             cp.ref_code AS p_ref, cp.title AS p_title, cp.category AS p_cat, cp.status AS p_status, cp.created_at AS p_created, lp.ward_zone AS p_ward,
             cd.ref_code AS d_ref, cd.title AS d_title, cd.category AS d_cat, cd.status AS d_status, cd.created_at AS d_created, ld.ward_zone AS d_ward
           FROM duplicate_relationships dr
           JOIN complaints cp ON cp.id = dr.primary_complaint_id
           JOIN locations lp ON lp.id = cp.location_id
           JOIN complaints cd ON cd.id = dr.duplicate_complaint_id
           JOIN locations ld ON ld.id = cd.location_id
           WHERE dr.primary_complaint_id = ? OR dr.duplicate_complaint_id = ?
           ORDER BY dr.created_at DESC`,
        )
        .all(base.id, base.id) as Array<Record<string, unknown>>)
    : [];

  return {
    ...base,
    images,
    imageCount: images.length,
    statusHistory,
    assignments,
    feedback,
    canGiveFeedback: Boolean(base.canGiveFeedback && !feedback),
    duplicates: dupRows.map(mapDuplicatePair),
  };
}

export function mapDuplicatePair(row: Record<string, unknown>): DuplicatePair {
  return {
    id: String(row.id),
    primaryComplaintId: String(row.primary_complaint_id),
    primaryRefCode: String(row.p_ref),
    primaryTitle: String(row.p_title),
    primaryCategory: String(row.p_cat) as IssueCategory,
    primaryStatus: String(row.p_status) as ComplaintStatus,
    primaryWard: String(row.p_ward),
    primaryCreatedAt: String(row.p_created),
    duplicateComplaintId: String(row.duplicate_complaint_id),
    duplicateRefCode: String(row.d_ref),
    duplicateTitle: String(row.d_title),
    duplicateCategory: String(row.d_cat) as IssueCategory,
    duplicateStatus: String(row.d_status) as ComplaintStatus,
    duplicateWard: String(row.d_ward),
    duplicateCreatedAt: String(row.d_created),
    similarityScore: Number(row.similarity_score),
    distanceMeters: Number(row.distance_meters),
    detectionMethod: String(row.detection_method),
    status: String(row.status) as DuplicatePair['status'],
    createdAt: String(row.created_at),
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
  };
}

export function mapPublicPin(row: Record<string, unknown>): PublicComplaintPin {
  const shareExact = Number(row.share_exact_publicly) === 1;
  return {
    id: String(row.id),
    refCode: String(row.ref_code),
    title: String(row.title),
    category: String(row.category) as IssueCategory,
    status: String(row.status) as ComplaintStatus,
    severity: String(row.severity) as Severity,
    priorityScore: Number(row.priority_score),
    priorityBand: String(row.priority_band) as PriorityBand,
    latitude: shareExact ? Number(row.latitude) : Number(row.approx_latitude),
    longitude: shareExact ? Number(row.longitude) : Number(row.approx_longitude),
    isApproximate: !shareExact,
    wardZone: String(row.ward_zone),
    areaLabel: shareExact ? String(row.landmark || row.address) : `${String(row.ward_zone)} (approx.)`,
    departmentName: row.dept_name ? String(row.dept_name) : null,
    isDemo: Number(row.is_demo) === 1,
    createdAt: String(row.created_at),
  };
}

export function mapNotification(row: Record<string, unknown>): NotificationItem {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    complaintId: row.complaint_id ? String(row.complaint_id) : null,
    complaintRefCode: row.ref_code ? String(row.ref_code) : null,
    title: String(row.title),
    message: String(row.message),
    type: String(row.type) as NotificationItem['type'],
    isRead: Number(row.is_read) === 1,
    createdAt: String(row.created_at),
  };
}

export function mapAuditLog(row: Record<string, unknown>): AuditLogEntry {
  let details: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row.details_json || '{}'));
    if (parsed && typeof parsed === 'object') details = parsed as Record<string, unknown>;
  } catch {
    details = {};
  }
  return {
    id: String(row.id),
    actorId: row.actor_id ? String(row.actor_id) : null,
    actorName: String(row.actor_name),
    actorRole: String(row.actor_role),
    action: String(row.action),
    entityType: String(row.entity_type),
    entityId: row.entity_id ? String(row.entity_id) : null,
    details,
    createdAt: String(row.created_at),
  };
}
