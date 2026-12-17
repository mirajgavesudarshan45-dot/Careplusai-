import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { ExternalLink, RefreshCw, Upload } from 'lucide-react';
import {
  CATEGORY_LABELS,
  IMAGE_ROLE_LABELS,
  PRIORITY_BAND_LABELS,
  STATUS_LABELS,
} from '../shared/types.ts';
import type { ComplaintRecord, ImageRole } from '../shared/types.ts';
import { ApiError } from '../lib/api.ts';
import {
  formatDateTime,
  priorityTextClass,
  statusTextClass,
} from '../lib/format.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { CivicMap } from '../components/CivicMap.tsx';
import { SafeImage } from '../components/SafeImage.tsx';
import type { AppRoute } from '../components/WorkspaceLayout.tsx';

interface FieldOfficerDashboardPageProps {
  onNavigate: (route: AppRoute, param?: string) => void;
  onNotify: (message: string) => void;
}

export function FieldOfficerDashboardPage({
  onNavigate,
  onNotify,
}: FieldOfficerDashboardPageProps) {
  const { user, apiFetch, refreshUnread } = useAuth();
  const [queue, setQueue] = useState<ComplaintRecord[]>([]);
  const [selected, setSelected] = useState<ComplaintRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [uploadRole, setUploadRole] = useState<ImageRole>('after');
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ complaints: ComplaintRecord[] }>(
        '/api/complaints?sort=priority&scope=all',
      );
      setQueue(res.complaints);
      if (res.complaints.length > 0 && !selected) {
        const detail = await apiFetch<{ complaint: ComplaintRecord }>(
          `/api/complaints/${res.complaints[0].id}`,
        );
        setSelected(detail.complaint);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load assigned work.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, selected]);

  useEffect(() => {
    void loadQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectItem = async (id: string) => {
    setError(null);
    try {
      const res = await apiFetch<{ complaint: ComplaintRecord }>(`/api/complaints/${id}`);
      setSelected(res.complaint);
      setNote('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load task details.');
    }
  };

  const counts = useMemo(() => {
    const assigned = queue.filter((c) => c.status === 'assigned').length;
    const inProgress = queue.filter((c) => c.status === 'in_progress').length;
    const pendingVerify = queue.filter((c) => c.status === 'pending_verification').length;
    const done = queue.filter((c) => c.status === 'resolved' || c.status === 'verified_closed').length;
    return { assigned, inProgress, pendingVerify, done };
  }, [queue]);

  const updateStatus = async (status: 'in_progress' | 'pending_verification', e?: FormEvent) => {
    e?.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ complaint: ComplaintRecord }>(
        `/api/complaints/${selected.id}/status`,
        { method: 'PATCH', body: { status, note: note.trim() } },
      );
      setSelected(res.complaint);
      setNote('');
      onNotify(`Updated ${res.complaint.refCode} to ${STATUS_LABELS[res.complaint.status]}.`);
      const listRes = await apiFetch<{ complaints: ComplaintRecord[] }>(
        '/api/complaints?sort=priority&scope=all',
      );
      setQueue(listRes.complaints);
      void refreshUnread();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update status.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    if (!selected) return;
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('roleType', uploadRole);
      if (caption.trim()) fd.append('caption', caption.trim());
      for (const f of files.slice(0, 3)) fd.append('images', f);
      const res = await apiFetch<{ complaint: ComplaintRecord }>(
        `/api/complaints/${selected.id}/images`,
        { method: 'POST', formData: fd },
      );
      setSelected(res.complaint);
      setCaption('');
      onNotify('Field photograph uploaded.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to upload image.');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const isDirectlyAssigned = Boolean(selected && user && selected.assignedOfficerId === user.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0B192C]">Field officer workspace</h1>
          <p className="mt-1 text-sm text-[#475569]">
            {user?.departmentName ? `${user.departmentName} · ` : ''}
            Assigned tasks sorted by priority. Mark completed work for administrative verification.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadQueue()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0B192C] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-md"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh queue</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-3.5 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E2E8F0] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0]">
        <div className="p-4">
          <p className="text-xs text-[#64748B]">Assigned to start</p>
          <p className="mt-1 font-display text-2xl font-bold text-[#1D4ED8] tabular-nums">{counts.assigned}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[#64748B]">In progress</p>
          <p className="mt-1 font-display text-2xl font-bold text-[#B45309] tabular-nums">{counts.inProgress}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[#64748B]">Awaiting verification</p>
          <p className="mt-1 font-display text-2xl font-bold text-[#0F766E] tabular-nums">{counts.pendingVerify}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[#64748B]">Resolved</p>
          <p className="mt-1 font-display text-2xl font-bold text-[#15803D] tabular-nums">{counts.done}</p>
        </div>
      </div>

      {queue.length === 0 && !loading ? (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-12 text-center">
          <h2 className="text-base font-semibold text-[#0B192C]">No tasks currently assigned</h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Complaints dispatched to you or your department queue will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Task list */}
          <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
            {queue.map((item) => {
              const active = selected?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void selectItem(item.id)}
                  className={`w-full text-left p-4 transition-colors space-y-1.5 ${
                    active ? 'bg-[#EFF6FF]' : 'hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2 text-xs text-[#64748B]">
                    <span className="font-mono text-[#0B192C]">{item.refCode}</span>
                    <span className={priorityTextClass(item.priorityBand)}>
                      {PRIORITY_BAND_LABELS[item.priorityBand]} ({item.priorityScore})
                    </span>
                  </div>
                  <p className="text-sm font-medium text-[#0F172A] leading-snug">{item.title}</p>
                  <p className="text-xs text-[#64748B]">
                    <span className={statusTextClass(item.status)}>{STATUS_LABELS[item.status]}</span>
                    {' · '}
                    {item.location.wardZone}
                    {!item.assignedOfficerId ? ' · Team queue' : ''}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Active task detail */}
          <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-6">
            {!selected ? (
              <p className="text-sm text-[#64748B]">Select a task to view location and update progress.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
                  <div>
                    <p className="font-mono text-xs text-[#64748B]">
                      {selected.refCode} ·{' '}
                      <span className={statusTextClass(selected.status)}>
                        {STATUS_LABELS[selected.status]}
                      </span>
                    </p>
                    <h2 className="mt-1 text-lg font-bold text-[#0B192C]">{selected.title}</h2>
                    <p className="mt-0.5 text-xs text-[#64748B]">
                      {CATEGORY_LABELS[selected.category]} · Logged {formatDateTime(selected.createdAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('track', selected.refCode)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                  >
                    <span>Full history</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>

                <p className="text-sm text-[#334155] leading-relaxed">{selected.description}</p>

                <div className="space-y-2">
                  <CivicMap
                    markers={[
                      {
                        id: selected.id,
                        refCode: selected.refCode,
                        title: selected.title,
                        category: selected.category,
                        status: selected.status,
                        priorityBand: selected.priorityBand,
                        priorityScore: selected.priorityScore,
                        latitude: selected.location.latitude ?? selected.location.approxLatitude,
                        longitude: selected.location.longitude ?? selected.location.approxLongitude,
                        wardZone: selected.location.wardZone,
                      },
                    ]}
                    className="h-[220px] w-full"
                  />
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-[#475569]">
                    <span>
                      {selected.location.address}
                      {selected.location.landmark ? ` — ${selected.location.landmark}` : ''}
                    </span>
                    <a
                      href={`https://www.openstreetmap.org/?mlat=${encodeURIComponent(
                        String(selected.location.latitude ?? selected.location.approxLatitude),
                      )}&mlon=${encodeURIComponent(
                        String(selected.location.longitude ?? selected.location.approxLongitude),
                      )}#map=18/${encodeURIComponent(
                        String(selected.location.latitude ?? selected.location.approxLatitude),
                      )}/${encodeURIComponent(
                        String(selected.location.longitude ?? selected.location.approxLongitude),
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#1D4ED8] hover:underline font-medium whitespace-nowrap"
                    >
                      Navigate (OSM)
                    </a>
                  </div>
                </div>

                {/* Progress Actions */}
                <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
                  <h3 className="text-sm font-semibold text-[#0B192C]">Update field progress</h3>
                  <textarea
                    rows={2}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Record site observations, materials used, or completion notes..."
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    {(selected.status === 'assigned' || selected.status === 'in_progress') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void updateStatus('in_progress')}
                        className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md whitespace-nowrap"
                      >
                        {selected.status === 'assigned' ? 'Start Work (Claim Task)' : 'Save Progress Note'}
                      </button>
                    )}
                    {(selected.status === 'assigned' || selected.status === 'in_progress') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void updateStatus('pending_verification')}
                        className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 rounded-md whitespace-nowrap"
                      >
                        Mark Completed for Verification
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-[#64748B]">
                    Completed tasks move to Pending Verification until an administrator confirms
                    closure and notifies the citizen.
                  </p>
                </div>

                {/* Before/After Upload */}
                <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
                  <h3 className="text-sm font-semibold text-[#0B192C]">Before &amp; after photographs</h3>
                  {!isDirectlyAssigned ? (
                    <p className="text-xs text-[#64748B]">
                      Click <strong>Start Work (Claim Task)</strong> above to assign yourself before
                      uploading site photographs.
                    </p>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <select
                        value={uploadRole}
                        onChange={(e) => setUploadRole(e.target.value as ImageRole)}
                        aria-label="Photo stage"
                        className="px-3 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
                      >
                        <option value="before">Before work</option>
                        <option value="progress">Work in progress</option>
                        <option value="after">After work</option>
                      </select>
                      <input
                        type="text"
                        value={caption}
                        onChange={(e) => setCaption(e.target.value)}
                        placeholder="Caption (optional)"
                        className="flex-1 min-w-[160px] px-3 py-2 text-xs border border-[#CBD5E1] rounded-md"
                      />
                      <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0B192C] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-md cursor-pointer whitespace-nowrap">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{busy ? 'Uploading...' : 'Upload photo'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          capture="environment"
                          multiple
                          disabled={busy}
                          onChange={handleUpload}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  )}

                  {selected.images && selected.images.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
                      {selected.images.map((img) => (
                        <figure key={img.id} className="space-y-1">
                          <div className="aspect-[4/3] rounded overflow-hidden border border-[#E2E8F0]">
                            <SafeImage
                              src={img.url}
                              alt={img.caption || IMAGE_ROLE_LABELS[img.roleType]}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <figcaption className="text-[11px] text-[#64748B] truncate">
                            {IMAGE_ROLE_LABELS[img.roleType]}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
