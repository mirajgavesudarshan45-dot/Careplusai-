import { useEffect, useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import {
  CATEGORY_LABELS,
  COMPLAINT_STATUSES,
  ISSUE_CATEGORIES,
  STATUS_LABELS,
} from '../shared/types.ts';
import type { ComplaintRecord } from '../shared/types.ts';
import { ApiError } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { CivicMap } from '../components/CivicMap.tsx';
import type { MapMarkerItem } from '../components/CivicMap.tsx';
import { ComplaintTable } from '../components/ComplaintTable.tsx';
import type { AppRoute } from '../components/WorkspaceLayout.tsx';

interface CitizenDashboardPageProps {
  onNavigate: (route: AppRoute, param?: string) => void;
}

export function CitizenDashboardPage({ onNavigate }: CitizenDashboardPageProps) {
  const { user, apiFetch } = useAuth();
  const [complaints, setComplaints] = useState<ComplaintRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    apiFetch<{ complaints: ComplaintRecord[] }>('/api/complaints')
      .then((data) => {
        if (active) setComplaints(data.complaints);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : 'Unable to load your complaints.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch]);

  const counts = useMemo(() => {
    const total = complaints.length;
    const pending = complaints.filter((c) => c.status === 'submitted' || c.status === 'under_review').length;
    const inProgress = complaints.filter(
      (c) => c.status === 'assigned' || c.status === 'in_progress' || c.status === 'pending_verification',
    ).length;
    const resolved = complaints.filter(
      (c) => c.status === 'resolved' || c.status === 'verified_closed',
    ).length;
    return { total, pending, inProgress, resolved };
  }, [complaints]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return complaints.filter((c) => {
      if (statusFilter && c.status !== statusFilter) return false;
      if (categoryFilter && c.category !== categoryFilter) return false;
      if (q) {
        const hay = `${c.refCode} ${c.title} ${c.location.wardZone} ${c.location.address}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [complaints, statusFilter, categoryFilter, search]);

  const mapMarkers: MapMarkerItem[] = useMemo(
    () =>
      filtered.map((c) => ({
        id: c.id,
        refCode: c.refCode,
        title: c.title,
        category: c.category,
        status: c.status,
        priorityBand: c.priorityBand,
        priorityScore: c.priorityScore,
        latitude: c.location.latitude ?? c.location.approxLatitude,
        longitude: c.location.longitude ?? c.location.approxLongitude,
        wardZone: c.location.wardZone,
        isDemo: c.isDemo,
        isApproximate: c.location.isApproximateOnly,
      })),
    [filtered],
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0B192C]">
            Welcome back, {user?.fullName.split(' ')[0] || 'Resident'}
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            Your submitted live civic reports, locations, and resolution progress.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('report')}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Report an Issue</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-4 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
          {error}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E2E8F0] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0]">
        <div className="p-5">
          <p className="text-xs text-[#64748B]">Total submitted</p>
          <p className="mt-1.5 font-display text-3xl font-bold text-[#0B192C] tabular-nums">
            {loading ? '—' : counts.total}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#64748B]">Pending review</p>
          <p className="mt-1.5 font-display text-3xl font-bold text-[#B45309] tabular-nums">
            {loading ? '—' : counts.pending}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#64748B]">In progress</p>
          <p className="mt-1.5 font-display text-3xl font-bold text-[#1D4ED8] tabular-nums">
            {loading ? '—' : counts.inProgress}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#64748B]">Resolved</p>
          <p className="mt-1.5 font-display text-3xl font-bold text-[#15803D] tabular-nums">
            {loading ? '—' : counts.resolved}
          </p>
        </div>
      </div>

      {/* Filters & History */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-[#0B192C]">Complaint history</h2>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:w-56">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reference or title"
                aria-label="Search your complaints"
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
              className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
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
              className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
            >
              <option value="">All categories</option>
              {ISSUE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="bg-white border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-14 px-4 flex items-center gap-4">
                <div className="h-3.5 w-28 bg-[#E8EEF5] rounded" />
                <div className="h-3.5 flex-1 bg-[#F1F5F9] rounded" />
                <div className="h-3.5 w-24 bg-[#E8EEF5] rounded" />
              </div>
            ))}
          </div>
        ) : (
          <ComplaintTable
            complaints={filtered}
            showDepartment
            onSelect={(item) => onNavigate('track', item.refCode)}
            emptyTitle={complaints.length === 0 ? 'No complaints submitted yet' : 'No matching reports'}
            emptyDescription={
              complaints.length === 0
                ? 'Submit your first civic report with a photograph and map pin. AI will assist with categorization, structuring, and duplicate detection.'
                : 'Clear one or more filters to view your remaining reports.'
            }
            emptyActionLabel={complaints.length === 0 ? 'Submit First Report' : undefined}
            onEmptyAction={complaints.length === 0 ? () => onNavigate('report') : undefined}
          />
        )}
      </section>

      {/* Citizen Issue Map */}
      {complaints.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold text-[#0B192C]">Map of your reported issues</h2>
            <button
              type="button"
              onClick={() => onNavigate('map')}
              className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
            >
              View full public map
            </button>
          </div>
          <CivicMap
            markers={mapMarkers}
            className="h-[340px] w-full"
            onSelectMarker={(ref) => onNavigate('track', ref)}
          />
        </section>
      )}
    </div>
  );
}
