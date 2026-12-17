import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { ExternalLink, RefreshCw, Search, Upload, X } from 'lucide-react';
import {
  ALLOWED_STATUS_TRANSITIONS,
  CATEGORY_LABELS,
  CATEGORY_SHORT_LABELS,
  COMPLAINT_STATUSES,
  ISSUE_CATEGORIES,
  PRIORITY_BAND_LABELS,
  PRIORITY_BANDS,
  ROLE_LABELS,
  SAFETY_RISK_LABELS,
  SAFETY_RISKS,
  SEVERITY_LABELS,
  SEVERITIES,
  STATUS_LABELS,
  USER_ROLES,
} from '../shared/types.ts';
import type {
  AnalyticsSummary,
  AuditLogEntry,
  ComplaintRecord,
  ComplaintStatus,
  DataScope,
  Department,
  DuplicatePair,
  IssueCategory,
  SafetyRisk,
  Severity,
  UserPublic,
  UserRole,
} from '../shared/types.ts';
import { ApiError } from '../lib/api.ts';
import {
  formatAuditAction,
  formatDate,
  formatDateTime,
  formatDurationHours,
  statusTextClass,
} from '../lib/format.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { ComplaintTable } from '../components/ComplaintTable.tsx';
import { PriorityBreakdownPanel } from '../components/PriorityBreakdownPanel.tsx';
import type { AppRoute } from '../components/WorkspaceLayout.tsx';

interface AdminDashboardPageProps {
  onNavigate: (route: AppRoute, param?: string) => void;
  onNotify: (message: string) => void;
}

type AdminTab = 'queue' | 'duplicates' | 'teams' | 'audit';

export function AdminDashboardPage({ onNavigate, onNotify }: AdminDashboardPageProps) {
  const { apiFetch, bootstrap, refreshBootstrap, refreshUnread } = useAuth();
  const [tab, setTab] = useState<AdminTab>('queue');
  const [scope, setScope] = useState<DataScope>('live');
  const [scopeInit, setScopeInit] = useState(false);

  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [complaints, setComplaints] = useState<ComplaintRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicatePair[]>([]);
  const [dupStatusFilter, setDupStatusFilter] = useState<'flagged' | 'confirmed_merged' | 'dismissed'>('flagged');
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  // Queue filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [sort, setSort] = useState('priority');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected complaint drawer state
  const [selected, setSelected] = useState<ComplaintRecord | null>(null);
  const [triageCat, setTriageCat] = useState<IssueCategory>('pothole_road');
  const [triageSev, setTriageSev] = useState<Severity>('medium');
  const [triageRisk, setTriageRisk] = useState<SafetyRisk>('medium');
  const [assignDeptId, setAssignDeptId] = useState('');
  const [assignOfficerId, setAssignOfficerId] = useState('');
  const [assignNotes, setAssignNotes] = useState('');
  const [nextStatus, setNextStatus] = useState<ComplaintStatus>('under_review');
  const [statusNote, setStatusNote] = useState('');
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  // Create Department form
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [deptDesc, setDeptDesc] = useState('');
  const [deptEmail, setDeptEmail] = useState('');
  const [deptAck, setDeptAck] = useState(12);
  const [deptResolve, setDeptResolve] = useState(48);
  const [deptCats, setDeptCats] = useState<IssueCategory[]>([]);

  // Create Staff User form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('field_officer');
  const [newUserDept, setNewUserDept] = useState('');
  const [newUserZone, setNewUserZone] = useState('');
  const [teamError, setTeamError] = useState<string | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);

  useEffect(() => {
    if (!bootstrap || scopeInit) return;
    if (bootstrap.counts.live === 0 && bootstrap.counts.demo > 0) {
      setScope('all');
    }
    setScopeInit(true);
  }, [bootstrap, scopeInit]);

  const loadMeta = useCallback(async () => {
    const [deptRes, userRes] = await Promise.all([
      apiFetch<{ departments: Department[] }>('/api/admin/departments'),
      apiFetch<{ users: UserPublic[] }>('/api/admin/users'),
    ]);
    setDepartments(deptRes.departments);
    setUsers(userRes.users);
  }, [apiFetch]);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ scope, sort });
      if (statusFilter) params.set('status', statusFilter);
      if (categoryFilter) params.set('category', categoryFilter);
      if (priorityFilter) params.set('priority', priorityFilter);
      if (search.trim()) params.set('search', search.trim());

      const [listRes, analyticsRes] = await Promise.all([
        apiFetch<{ complaints: ComplaintRecord[] }>(`/api/complaints?${params.toString()}`),
        apiFetch<{ analytics: AnalyticsSummary }>(`/api/analytics?scope=${scope}`),
      ]);
      setComplaints(listRes.complaints);
      setAnalytics(analyticsRes.analytics);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load admin queue.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, scope, sort, statusFilter, categoryFilter, priorityFilter, search]);

  const loadDuplicates = useCallback(async () => {
    try {
      const res = await apiFetch<{ duplicates: DuplicatePair[] }>(
        `/api/duplicates?scope=${scope}&status=${dupStatusFilter}`,
      );
      setDuplicates(res.duplicates);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load duplicate flags.');
    }
  }, [apiFetch, scope, dupStatusFilter]);

  const loadAudit = useCallback(async () => {
    try {
      const res = await apiFetch<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs?limit=120');
      setAuditLogs(res.logs);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load audit logs.');
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    if (tab === 'queue') void loadQueue();
    else if (tab === 'duplicates') void loadDuplicates();
    else if (tab === 'audit') void loadAudit();
  }, [tab, loadQueue, loadDuplicates, loadAudit]);

  const openComplaintDrawer = async (item: ComplaintRecord) => {
    setDrawerError(null);
    setStatusNote('');
    setAssignNotes('');
    try {
      const res = await apiFetch<{ complaint: ComplaintRecord }>(`/api/complaints/${item.id}`);
      const c = res.complaint;
      setSelected(c);
      setTriageCat(c.category);
      setTriageSev(c.severity);
      setTriageRisk(c.publicSafetyRisk);
      setAssignDeptId(c.departmentId || '');
      setAssignOfficerId(c.assignedOfficerId || '');
      setNextStatus(c.status);
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Unable to load complaint detail.');
    }
  };

  const handleVerifyTriage = async () => {
    if (!selected) return;
    setDrawerBusy(true);
    setDrawerError(null);
    try {
      const res = await apiFetch<{ complaint: ComplaintRecord }>(
        `/api/complaints/${selected.id}/verify-triage`,
        {
          method: 'POST',
          body: { category: triageCat, severity: triageSev, publicSafetyRisk: triageRisk },
        },
      );
      setSelected(res.complaint);
      setNextStatus(res.complaint.status);
      onNotify(`Triage verified for ${res.complaint.refCode}.`);
      void loadQueue();
    } catch (err) {
      setDrawerError(err instanceof ApiError ? err.message : 'Unable to verify triage.');
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleAssign = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected || !assignDeptId) return;
    setDrawerBusy(true);
    setDrawerError(null);
    try {
      const res = await apiFetch<{ complaint: ComplaintRecord }>(
        `/api/complaints/${selected.id}/assign`,
        {
          method: 'POST',
          body: {
            departmentId: assignDeptId,
            officerId: assignOfficerId || null,
            notes: assignNotes.trim() || undefined,
          },
        },
      );
      setSelected(res.complaint);
      setNextStatus(res.complaint.status);
      setAssignNotes('');
      onNotify(`Assigned ${res.complaint.refCode}.`);
      void loadQueue();
      void refreshUnread();
    } catch (err) {
      setDrawerError(err instanceof ApiError ? err.message : 'Unable to assign complaint.');
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleStatusUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setDrawerBusy(true);
    setDrawerError(null);
    try {
      const res = await apiFetch<{ complaint: ComplaintRecord }>(
        `/api/complaints/${selected.id}/status`,
        {
          method: 'PATCH',
          body: { status: nextStatus, note: statusNote.trim() },
        },
      );
      setSelected(res.complaint);
      setStatusNote('');
      onNotify(`Updated ${res.complaint.refCode} to ${STATUS_LABELS[res.complaint.status]}.`);
      void loadQueue();
      void refreshUnread();
    } catch (err) {
      setDrawerError(err instanceof ApiError ? err.message : 'Unable to update status.');
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleResolutionUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    if (!selected) return;
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setDrawerBusy(true);
    setDrawerError(null);
    try {
      const fd = new FormData();
      fd.append('roleType', 'resolution');
      for (const f of files.slice(0, 3)) fd.append('images', f);
      const res = await apiFetch<{ complaint: ComplaintRecord }>(
        `/api/complaints/${selected.id}/images`,
        { method: 'POST', formData: fd },
      );
      setSelected(res.complaint);
      onNotify('Resolution photo uploaded.');
    } catch (err) {
      setDrawerError(err instanceof ApiError ? err.message : 'Unable to upload photo.');
    } finally {
      setDrawerBusy(false);
      e.target.value = '';
    }
  };

  const handleMergeDuplicate = async (pair: DuplicatePair) => {
    try {
      await apiFetch('/api/duplicates/merge', {
        method: 'POST',
        body: {
          relationshipId: pair.id,
          primaryComplaintId: pair.primaryComplaintId,
          duplicateComplaintId: pair.duplicateComplaintId,
        },
      });
      onNotify(`Merged ${pair.duplicateRefCode} into ${pair.primaryRefCode}.`);
      void loadDuplicates();
      void loadQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to merge duplicate.');
    }
  };

  const handleDismissDuplicate = async (pairId: string) => {
    try {
      await apiFetch(`/api/duplicates/${pairId}/dismiss`, { method: 'POST' });
      onNotify('Duplicate flag dismissed.');
      void loadDuplicates();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to dismiss flag.');
    }
  };

  const handleCreateDepartment = async (e: FormEvent) => {
    e.preventDefault();
    setTeamError(null);
    try {
      await apiFetch('/api/admin/departments', {
        method: 'POST',
        body: {
          name: deptName,
          code: deptCode.toUpperCase(),
          description: deptDesc,
          contactEmail: deptEmail,
          slaAckHours: deptAck,
          slaResolveHours: deptResolve,
          defaultCategories: deptCats,
        },
      });
      setDeptName('');
      setDeptCode('');
      setDeptDesc('');
      setDeptEmail('');
      setDeptCats([]);
      onNotify('Department created.');
      void loadMeta();
    } catch (err) {
      setTeamError(err instanceof ApiError ? err.message : 'Unable to create department.');
    }
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setTeamError(null);
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: {
          fullName: newUserName,
          email: newUserEmail,
          password: newUserPass,
          role: newUserRole,
          departmentId: newUserDept || null,
          zone: newUserZone || undefined,
        },
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPass('');
      setNewUserZone('');
      onNotify('Staff account created.');
      void loadMeta();
    } catch (err) {
      setTeamError(err instanceof ApiError ? err.message : 'Unable to create account.');
    }
  };

  const handleToggleUserActive = async (target: UserPublic) => {
    try {
      await apiFetch(`/api/admin/users/${target.id}`, {
        method: 'PATCH',
        body: { isActive: !target.isActive },
      });
      onNotify(`${target.fullName} ${target.isActive ? 'deactivated' : 'reactivated'}.`);
      void loadMeta();
    } catch (err) {
      setTeamError(err instanceof ApiError ? err.message : 'Unable to update user.');
    }
  };

  const handleDemoAction = async (action: 'load' | 'clear') => {
    setDemoBusy(true);
    try {
      if (action === 'load') {
        await apiFetch('/api/admin/demo-data', { method: 'POST' });
        onNotify('Loaded 8 sample pilot records (clearly labeled as sample).');
      } else {
        await apiFetch('/api/admin/demo-data', { method: 'DELETE' });
        onNotify('Cleared sample pilot records. Live data is untouched.');
      }
      await refreshBootstrap();
      void loadQueue();
      void loadDuplicates();
      void loadAudit();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update sample dataset.');
    } finally {
      setDemoBusy(false);
    }
  };

  const officers = users.filter((u) => (u.role === 'field_officer' || u.role === 'admin') && u.isActive);
  const allowedStatuses: ComplaintStatus[] = selected
    ? Array.from(new Set<ComplaintStatus>([selected.status, ...ALLOWED_STATUS_TRANSITIONS[selected.status]]))
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0B192C]">Administrator console</h1>
          <p className="mt-1 text-sm text-[#475569]">
            Verify AI triage, dispatch teams, review duplicate flags, and manage pilot configuration.
          </p>
        </div>

        <div className="inline-flex items-center p-1 bg-[#E8EEF5] rounded-md" role="group" aria-label="Dataset scope">
          {(
            [
              { id: 'live', label: `Live (${bootstrap?.counts.live ?? 0})` },
              { id: 'demo', label: `Sample (${bootstrap?.counts.demo ?? 0})` },
              { id: 'all', label: 'All' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setScope(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap tabular-nums ${
                scope === item.id
                  ? 'bg-white text-[#0B192C] shadow-xs'
                  : 'text-[#475569] hover:text-[#0B192C]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Section Tabs */}
      <div className="border-b border-[#E2E8F0] flex items-center gap-6 overflow-x-auto" role="tablist">
        {(
          [
            { id: 'queue', label: 'Triage Queue' },
            { id: 'duplicates', label: 'Duplicate Review' },
            { id: 'teams', label: 'Departments & Teams' },
            { id: 'audit', label: 'Pilot Data & Audit Log' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              tab === item.id
                ? 'border-[#1D4ED8] text-[#0B192C]'
                : 'border-transparent text-[#64748B] hover:text-[#0B192C]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="p-3.5 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
          {error}
        </div>
      )}

      {/* TAB 1: TRIAGE QUEUE */}
      {tab === 'queue' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 bg-white border border-[#E2E8F0] rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0]">
            {[
              { label: 'Total', value: analytics?.counts.total ?? 0, tone: 'text-[#0B192C]' },
              { label: 'New', value: analytics?.counts.newReports ?? 0, tone: 'text-[#B45309]' },
              { label: 'High priority', value: analytics?.counts.priorityHighOrUrgent ?? 0, tone: 'text-[#B91C1C]' },
              { label: 'Assigned', value: analytics?.counts.assigned ?? 0, tone: 'text-[#1D4ED8]' },
              { label: 'Resolved', value: (analytics?.counts.resolved ?? 0) + (analytics?.counts.verifiedClosed ?? 0), tone: 'text-[#15803D]' },
              { label: 'Avg ack', value: formatDurationHours(analytics?.pilotMetrics.avgAckHours), tone: 'text-[#0B192C]', small: true },
              { label: 'Avg resolve', value: formatDurationHours(analytics?.pilotMetrics.avgResolveHours), tone: 'text-[#0B192C]', small: true },
            ].map((kpi) => (
              <div key={kpi.label} className="p-4">
                <p className="text-[11px] text-[#64748B] truncate">{kpi.label}</p>
                <p
                  className={`mt-1 font-display font-bold tabular-nums ${kpi.tone} ${
                    kpi.small ? 'text-base' : 'text-2xl'
                  }`}
                >
                  {kpi.value}
                </p>
              </div>
            ))}
          </div>

          {/* Filter Toolbar */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative min-w-[200px] flex-1 max-w-xs">
                <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search reference, title, or ward"
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
              >
                <option value="">All statuses</option>
                {COMPLAINT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="Filter by category"
                className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
              >
                <option value="">All categories</option>
                {ISSUE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                aria-label="Filter by priority"
                className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
              >
                <option value="">All priorities</option>
                {PRIORITY_BANDS.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_BAND_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                aria-label="Sort complaints"
                className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
              >
                <option value="priority">Sort: Highest priority</option>
                <option value="newest">Sort: Newest first</option>
                <option value="oldest">Sort: Oldest first</option>
                <option value="updated">Sort: Recently updated</option>
              </select>
              <button
                type="button"
                onClick={() => void loadQueue()}
                aria-label="Refresh queue"
                className="p-2 text-[#475569] hover:text-[#0B192C] border border-[#CBD5E1] rounded-md"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <ComplaintTable
            complaints={complaints}
            showDepartment
            showOfficer
            onSelect={(item) => void openComplaintDrawer(item)}
            emptyTitle={scope === 'live' ? 'No live reports submitted yet' : 'No reports match these filters'}
            emptyDescription={
              scope === 'live'
                ? 'Switch to All or Sample above to inspect the demonstration pilot records, or log a new live report.'
                : 'Clear one or more active filters.'
            }
          />
        </div>
      )}

      {/* TAB 2: DUPLICATE REVIEW */}
      {tab === 'duplicates' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-[#475569]">
              Merging marks the duplicate ticket as linked to the primary report, notifies the
              reporter, and recalculates the primary report&apos;s recurrence score.
            </p>
            <div className="inline-flex p-1 bg-[#E8EEF5] rounded-md">
              {(
                [
                  { id: 'flagged', label: 'Flagged' },
                  { id: 'confirmed_merged', label: 'Merged' },
                  { id: 'dismissed', label: 'Dismissed' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setDupStatusFilter(item.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-sm whitespace-nowrap ${
                    dupStatusFilter === item.id
                      ? 'bg-white text-[#0B192C] shadow-xs'
                      : 'text-[#475569]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {duplicates.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-10 text-center text-sm text-[#64748B]">
              No duplicate pairs with status &ldquo;{dupStatusFilter.replace('_', ' ')}&rdquo; in the
              selected dataset scope.
            </div>
          ) : (
            <div className="space-y-4">
              {duplicates.map((pair) => (
                <div key={pair.id} className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs pb-3 border-b border-[#E2E8F0]">
                    <span className="font-mono font-medium text-[#B45309] tabular-nums">
                      {Math.round(pair.similarityScore * 100)}% combined similarity ·{' '}
                      {pair.distanceMeters} m apart
                    </span>
                    <span className="text-[#64748B]">
                      Method: {pair.detectionMethod.replace(/_/g, ' ')} · Flagged{' '}
                      {formatDate(pair.createdAt)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-[#15803D]">Primary (keep)</p>
                      <button
                        type="button"
                        onClick={() => onNavigate('track', pair.primaryRefCode)}
                        className="font-mono text-xs text-[#1D4ED8] hover:underline"
                      >
                        {pair.primaryRefCode}
                      </button>
                      <p className="text-sm font-semibold text-[#0B192C]">{pair.primaryTitle}</p>
                      <p className="text-xs text-[#64748B]">
                        {CATEGORY_SHORT_LABELS[pair.primaryCategory]} ·{' '}
                        {STATUS_LABELS[pair.primaryStatus]} · {pair.primaryWard}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-[#B45309]">Candidate duplicate</p>
                      <button
                        type="button"
                        onClick={() => onNavigate('track', pair.duplicateRefCode)}
                        className="font-mono text-xs text-[#1D4ED8] hover:underline"
                      >
                        {pair.duplicateRefCode}
                      </button>
                      <p className="text-sm font-semibold text-[#0B192C]">{pair.duplicateTitle}</p>
                      <p className="text-xs text-[#64748B]">
                        {CATEGORY_SHORT_LABELS[pair.duplicateCategory]} ·{' '}
                        {STATUS_LABELS[pair.duplicateStatus]} · {pair.duplicateWard}
                      </p>
                    </div>
                  </div>
                  {pair.status === 'flagged' && (
                    <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[#E2E8F0]">
                      <button
                        type="button"
                        onClick={() => void handleMergeDuplicate(pair)}
                        className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md whitespace-nowrap"
                      >
                        Merge {pair.duplicateRefCode} into {pair.primaryRefCode}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDismissDuplicate(pair.id)}
                        className="px-4 py-2 text-xs font-medium text-[#475569] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-md whitespace-nowrap"
                      >
                        Keep separate (dismiss)
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DEPARTMENTS & TEAMS */}
      {tab === 'teams' && (
        <div className="space-y-8">
          {teamError && (
            <div role="alert" className="p-3.5 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
              {teamError}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Users list + create */}
            <section className="lg:col-span-7 space-y-4">
              <h2 className="text-lg font-semibold text-[#0B192C]">Accounts &amp; field officers</h2>
              <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                        <th className="py-2.5 px-4">Name &amp; Email</th>
                        <th className="py-2.5 px-4">Role</th>
                        <th className="py-2.5 px-4">Department</th>
                        <th className="py-2.5 px-4 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {users.map((u) => (
                        <tr key={u.id}>
                          <td className="py-3 px-4">
                            <p className="font-medium text-[#0B192C]">{u.fullName}</p>
                            <p className="text-[#64748B]">{u.email}</p>
                          </td>
                          <td className="py-3 px-4 text-[#334155] whitespace-nowrap">
                            {ROLE_LABELS[u.role]}
                          </td>
                          <td className="py-3 px-4 text-[#475569]">
                            {u.departmentName || '—'}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void handleToggleUserActive(u)}
                              className={`text-xs font-medium hover:underline ${
                                u.isActive ? 'text-[#15803D]' : 'text-[#B91C1C]'
                              }`}
                            >
                              {u.isActive ? 'Active' : 'Inactive'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <section className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
              <h3 className="text-base font-semibold text-[#0B192C]">Provision staff account</h3>
              <form onSubmit={handleCreateUser} className="space-y-3">
                <input
                  type="text"
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  placeholder="Full name"
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                />
                <input
                  type="email"
                  required
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  placeholder="Email address"
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newUserPass}
                  onChange={(e) => setNewUserPass(e.target.value)}
                  placeholder="Initial password (min 8 characters)"
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                />
                <div className="grid grid-cols-2 gap-3">
                  <select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                    aria-label="Account role"
                    className="px-3 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
                  >
                    {USER_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newUserDept}
                    onChange={(e) => setNewUserDept(e.target.value)}
                    aria-label="Department"
                    className="px-3 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
                  >
                    <option value="">No department</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  value={newUserZone}
                  onChange={(e) => setNewUserZone(e.target.value)}
                  placeholder="Assigned zone (optional)"
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                />
                <button
                  type="submit"
                  className="w-full py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md"
                >
                  Create Account
                </button>
              </form>
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start pt-6 border-t border-[#E2E8F0]">
            <section className="lg:col-span-7 space-y-4">
              <h2 className="text-lg font-semibold text-[#0B192C]">Configured departments</h2>
              <div className="bg-white border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
                {departments.map((d) => (
                  <div key={d.id} className="p-4 space-y-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-semibold text-[#0B192C]">
                        {d.name}{' '}
                        <span className="font-mono text-xs font-normal text-[#64748B]">({d.code})</span>
                      </p>
                      <span className="text-xs text-[#475569] tabular-nums">
                        SLA: ack {d.slaAckHours}h · resolve {d.slaResolveHours}h
                      </span>
                    </div>
                    <p className="text-xs text-[#475569]">{d.description}</p>
                    <p className="text-[11px] text-[#64748B]">
                      Auto-routes:{' '}
                      {d.defaultCategories.length > 0
                        ? d.defaultCategories.map((c) => CATEGORY_SHORT_LABELS[c]).join(', ')
                        : 'Manual assignment'}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            <section className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
              <h3 className="text-base font-semibold text-[#0B192C]">Add department</h3>
              <form onSubmit={handleCreateDepartment} className="space-y-3">
                <div className="grid grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    value={deptName}
                    onChange={(e) => setDeptName(e.target.value)}
                    placeholder="Department name"
                    className="col-span-2 px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                  />
                  <input
                    type="text"
                    required
                    value={deptCode}
                    onChange={(e) => setDeptCode(e.target.value)}
                    placeholder="CODE"
                    className="px-3 py-2 text-sm font-mono uppercase border border-[#CBD5E1] rounded-md"
                  />
                </div>
                <textarea
                  rows={2}
                  required
                  value={deptDesc}
                  onChange={(e) => setDeptDesc(e.target.value)}
                  placeholder="Scope of maintenance responsibilities"
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                />
                <input
                  type="email"
                  value={deptEmail}
                  onChange={(e) => setDeptEmail(e.target.value)}
                  placeholder="Contact email (optional)"
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                />
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#64748B] mb-1">Ack SLA (hours)</label>
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={deptAck}
                      onChange={(e) => setDeptAck(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm tabular-nums border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64748B] mb-1">Resolve SLA (hours)</label>
                    <input
                      type="number"
                      min={1}
                      max={2160}
                      value={deptResolve}
                      onChange={(e) => setDeptResolve(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm tabular-nums border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                </div>
                <fieldset className="space-y-1.5">
                  <legend className="text-[11px] text-[#64748B]">Default categories</legend>
                  <div className="grid grid-cols-2 gap-1.5">
                    {ISSUE_CATEGORIES.map((c) => (
                      <label key={c} className="inline-flex items-center gap-1.5 text-xs text-[#334155]">
                        <input
                          type="checkbox"
                          checked={deptCats.includes(c)}
                          onChange={(e) =>
                            setDeptCats((prev) =>
                              e.target.checked ? [...prev, c] : prev.filter((x) => x !== c),
                            )
                          }
                          className="h-3.5 w-3.5 rounded border-[#CBD5E1]"
                        />
                        <span>{CATEGORY_SHORT_LABELS[c]}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <button
                  type="submit"
                  className="w-full py-2 text-xs font-medium text-white bg-[#0B192C] hover:bg-[#10243E] rounded-md"
                >
                  Save Department
                </button>
              </form>
            </section>
          </div>
        </div>
      )}

      {/* TAB 4: PILOT DATA & AUDIT LOG */}
      {tab === 'audit' && (
        <div className="space-y-6">
          <section className="bg-white border border-[#E2E8F0] rounded-lg p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="max-w-2xl">
              <h2 className="text-base font-semibold text-[#0B192C]">
                Sample pilot dataset controls
              </h2>
              <p className="mt-1 text-xs text-[#475569] leading-relaxed">
                Demonstration records are flagged <span className="font-mono">is_demo = 1</span>,
                contain zero real user accounts or personal data, and are kept separate from live
                counts by default. Remove them before starting a live community pilot.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                disabled={demoBusy}
                onClick={() => void handleDemoAction('load')}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md whitespace-nowrap"
              >
                Load / Reset 8 Sample Records
              </button>
              <button
                type="button"
                disabled={demoBusy}
                onClick={() => void handleDemoAction('clear')}
                className="px-4 py-2 text-xs font-medium text-[#B91C1C] border border-[#FECACA] hover:bg-[#FEF2F2] disabled:opacity-60 rounded-md whitespace-nowrap"
              >
                Clear Sample Records
              </button>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-[#0B192C]">Security &amp; workflow audit log</h2>
              <button
                type="button"
                onClick={() => void loadAudit()}
                className="text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                Refresh
              </button>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                      <th className="py-2.5 px-4 whitespace-nowrap">Timestamp</th>
                      <th className="py-2.5 px-4">Actor</th>
                      <th className="py-2.5 px-4">Action</th>
                      <th className="py-2.5 px-4">Entity</th>
                      <th className="py-2.5 px-4">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-[#64748B] tabular-nums whitespace-nowrap">
                          {formatDateTime(log.createdAt)}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span className="font-medium text-[#0B192C]">{log.actorName}</span>{' '}
                          <span className="text-[#64748B]">({log.actorRole})</span>
                        </td>
                        <td className="py-2.5 px-4 font-medium text-[#0F172A] whitespace-nowrap">
                          {formatAuditAction(log.action)}
                        </td>
                        <td className="py-2.5 px-4 text-[#475569] whitespace-nowrap">
                          {log.entityType}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-[#64748B] max-w-sm truncate">
                          {Object.keys(log.details).length > 0 ? JSON.stringify(log.details) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Triage Slide-Over Drawer */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#071222]/55"
          role="dialog"
          aria-modal="true"
          aria-label={`Triage ${selected.refCode}`}
          onClick={() => setSelected(null)}
        >
          <div
            className="w-full max-w-xl bg-white h-full overflow-y-auto border-l border-[#E2E8F0] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="font-mono text-xs text-[#64748B]">
                  {selected.refCode}
                  {selected.isDemo ? ' · Sample pilot' : ''} ·{' '}
                  <span className={statusTextClass(selected.status)}>
                    {STATUS_LABELS[selected.status]}
                  </span>
                </p>
                <h2 className="mt-0.5 text-base font-bold text-[#0B192C] leading-snug">
                  {selected.title}
                </h2>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const ref = selected.refCode;
                    setSelected(null);
                    onNavigate('track', ref);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                >
                  <span>Full view</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="Close triage panel"
                  className="p-1.5 text-[#475569] hover:text-[#0B192C] rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-6 flex-1">
              {drawerError && (
                <p className="p-3 text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
                  {drawerError}
                </p>
              )}

              <div className="space-y-2 text-xs text-[#475569]">
                <p className="text-sm text-[#334155] leading-relaxed">{selected.description}</p>
                <p>
                  <strong className="text-[#0B192C]">Location:</strong> {selected.location.address} (
                  {selected.location.wardZone})
                </p>
                {selected.reporter && (
                  <p>
                    <strong className="text-[#0B192C]">Reporter:</strong>{' '}
                    {selected.reporter.fullName}
                    {selected.reporter.email ? ` · ${selected.reporter.email}` : ''}
                    {selected.reporter.phone ? ` · ${selected.reporter.phone}` : ''}
                  </p>
                )}
                {selected.aiPredictedCategory && (
                  <p className="tabular-nums">
                    <strong className="text-[#0B192C]">AI suggestion:</strong>{' '}
                    {CATEGORY_LABELS[selected.aiPredictedCategory]}
                    {selected.aiConfidence !== null
                      ? ` (${Math.round(selected.aiConfidence * 100)}%)`
                      : ''}
                    {selected.aiSummary ? ` — ${selected.aiSummary}` : ''}
                  </p>
                )}
              </div>

              {/* Verify AI Triage */}
              <div className="pt-5 border-t border-[#E2E8F0] space-y-3">
                <h3 className="text-sm font-semibold text-[#0B192C]">
                  1. Verify classification &amp; priority
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    value={triageCat}
                    onChange={(e) => setTriageCat(e.target.value as IssueCategory)}
                    aria-label="Verified category"
                    className="px-2.5 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
                  >
                    {ISSUE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {CATEGORY_SHORT_LABELS[c]}
                      </option>
                    ))}
                  </select>
                  <select
                    value={triageSev}
                    onChange={(e) => setTriageSev(e.target.value as Severity)}
                    aria-label="Verified severity"
                    className="px-2.5 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
                  >
                    {SEVERITIES.map((s) => (
                      <option key={s} value={s}>
                        {SEVERITY_LABELS[s]}
                      </option>
                    ))}
                  </select>
                  <select
                    value={triageRisk}
                    onChange={(e) => setTriageRisk(e.target.value as SafetyRisk)}
                    aria-label="Verified safety risk"
                    className="px-2.5 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
                  >
                    {SAFETY_RISKS.map((r) => (
                      <option key={r} value={r}>
                        {SAFETY_RISK_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={drawerBusy}
                  onClick={() => void handleVerifyTriage()}
                  className="px-3.5 py-2 text-xs font-medium text-[#0B192C] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] rounded-md"
                >
                  Save &amp; Verify Priority
                </button>
              </div>

              {/* Assign */}
              <form onSubmit={handleAssign} className="pt-5 border-t border-[#E2E8F0] space-y-3">
                <h3 className="text-sm font-semibold text-[#0B192C]">
                  2. Assign department &amp; field officer
                </h3>
                <select
                  required
                  value={assignDeptId}
                  onChange={(e) => setAssignDeptId(e.target.value)}
                  aria-label="Responsible department"
                  className="w-full px-3 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
                >
                  <option value="">Select department...</option>
                  {departments
                    .filter((d) => d.isActive)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </select>
                <select
                  value={assignOfficerId}
                  onChange={(e) => setAssignOfficerId(e.target.value)}
                  aria-label="Assigned field officer"
                  className="w-full px-3 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
                >
                  <option value="">Department queue (unassigned officer)</option>
                  {officers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.fullName}
                      {o.departmentName ? ` — ${o.departmentName}` : ''}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={assignNotes}
                  onChange={(e) => setAssignNotes(e.target.value)}
                  placeholder="Internal dispatch note (optional)"
                  className="w-full px-3 py-2 text-xs border border-[#CBD5E1] rounded-md"
                />
                <button
                  type="submit"
                  disabled={drawerBusy || !assignDeptId}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md"
                >
                  Assign Team
                </button>
              </form>

              {/* Status & Resolution Photo */}
              <form onSubmit={handleStatusUpdate} className="pt-5 border-t border-[#E2E8F0] space-y-3">
                <h3 className="text-sm font-semibold text-[#0B192C]">
                  3. Update status &amp; evidence
                </h3>
                <select
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as ComplaintStatus)}
                  aria-label="New status"
                  className="w-full px-3 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
                >
                  {allowedStatuses.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
                <textarea
                  rows={2}
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  placeholder="Public status update note..."
                  className="w-full px-3 py-2 text-xs border border-[#CBD5E1] rounded-md"
                />
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={drawerBusy}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-[#0B192C] hover:bg-[#10243E] disabled:opacity-60 rounded-md"
                  >
                    Update Status
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0B192C] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-md cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload resolution photo</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      disabled={drawerBusy}
                      onChange={handleResolutionUpload}
                      className="sr-only"
                    />
                  </label>
                </div>
              </form>

              <div className="pt-5 border-t border-[#E2E8F0]">
                <PriorityBreakdownPanel
                  breakdown={selected.priorityBreakdown}
                  verifiedByAdmin={selected.priorityVerifiedByAdmin}
                  compact
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
