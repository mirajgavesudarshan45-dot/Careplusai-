import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { ExternalLink, Search, Star, Upload, X } from 'lucide-react';
import {
  ALLOWED_STATUS_TRANSITIONS,
  CATEGORY_LABELS,
  IMAGE_ROLE_LABELS,
  LOCATION_CONTEXT_LABELS,
  SEVERITY_LABELS,
  STATUS_LABELS,
} from '../shared/types.ts';
import type { ComplaintRecord, ComplaintStatus, ImageRole } from '../shared/types.ts';
import { ApiError } from '../lib/api.ts';
import {
  formatBytes,
  formatDateTime,
  severityTextClass,
  statusTextClass,
} from '../lib/format.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { CivicMap } from '../components/CivicMap.tsx';
import { PriorityBreakdownPanel } from '../components/PriorityBreakdownPanel.tsx';
import { SafeImage } from '../components/SafeImage.tsx';
import { StatusTimeline } from '../components/StatusTimeline.tsx';
import type { AppRoute } from '../components/WorkspaceLayout.tsx';

interface TrackComplaintPageProps {
  initialRefCode?: string;
  onNavigate: (route: AppRoute, param?: string) => void;
  onNotify: (message: string) => void;
}

export function TrackComplaintPage({
  initialRefCode,
  onNavigate,
  onNotify,
}: TrackComplaintPageProps) {
  const { user, apiFetch, refreshUnread } = useAuth();
  const [queryRef, setQueryRef] = useState(initialRefCode || '');
  const [complaint, setComplaint] = useState<ComplaintRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; caption: string } | null>(null);

  // Feedback form
  const [rating, setRating] = useState(5);
  const [outcomeVerified, setOutcomeVerified] = useState(true);
  const [feedbackComment, setFeedbackComment] = useState('');
  const [submittingFb, setSubmittingFb] = useState(false);

  // Staff inline status / evidence update
  const [nextStatus, setNextStatus] = useState<ComplaintStatus>('in_progress');
  const [statusNote, setStatusNote] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [uploadRole, setUploadRole] = useState<ImageRole>('progress');
  const [uploadCaption, setUploadCaption] = useState('');
  const [uploading, setUploading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadByRef = useCallback(
    async (ref: string) => {
      const cleaned = ref.trim().toUpperCase();
      if (!cleaned) return;
      setLoading(true);
      setError(null);
      setActionError(null);
      try {
        const res = await apiFetch<{ complaint: ComplaintRecord }>(
          `/api/complaints/track/${encodeURIComponent(cleaned)}`,
        );
        setComplaint(res.complaint);
        setNextStatus(res.complaint.status);
        setQueryRef(res.complaint.refCode);
      } catch (err) {
        setComplaint(null);
        setError(err instanceof ApiError ? err.message : 'Unable to locate report.');
      } finally {
        setLoading(false);
      }
    },
    [apiFetch],
  );

  useEffect(() => {
    if (initialRefCode) {
      void loadByRef(initialRefCode);
    }
  }, [initialRefCode, loadByRef]);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    if (!queryRef.trim()) return;
    onNavigate('track', queryRef.trim().toUpperCase());
    void loadByRef(queryRef);
  };

  const handleFeedbackSubmit = async (e: FormEvent, requestReopen = false) => {
    e.preventDefault();
    if (!complaint) return;
    setSubmittingFb(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ complaint: ComplaintRecord }>(
        `/api/complaints/${complaint.id}/feedback`,
        {
          method: 'POST',
          body: {
            rating,
            outcomeVerified: requestReopen ? false : outcomeVerified,
            comment: feedbackComment.trim() || undefined,
            requestReopen,
          },
        },
      );
      setComplaint(res.complaint);
      onNotify(requestReopen ? 'Report reopened for follow-up.' : 'Thank you — feedback recorded.');
      void refreshUnread();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to save feedback.');
    } finally {
      setSubmittingFb(false);
    }
  };

  const handleStatusSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!complaint) return;
    setUpdatingStatus(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ complaint: ComplaintRecord }>(
        `/api/complaints/${complaint.id}/status`,
        {
          method: 'PATCH',
          body: { status: nextStatus, note: statusNote.trim(), isInternal: isInternalNote },
        },
      );
      setComplaint(res.complaint);
      setStatusNote('');
      setIsInternalNote(false);
      onNotify(`Status updated to ${STATUS_LABELS[res.complaint.status]}.`);
      void refreshUnread();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to update status.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleEvidenceUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    if (!complaint) return;
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setUploading(true);
    setActionError(null);
    try {
      const fd = new FormData();
      fd.append('roleType', uploadRole);
      if (uploadCaption.trim()) fd.append('caption', uploadCaption.trim());
      for (const f of files.slice(0, 3)) fd.append('images', f);
      const res = await apiFetch<{ complaint: ComplaintRecord }>(
        `/api/complaints/${complaint.id}/images`,
        { method: 'POST', formData: fd },
      );
      setComplaint(res.complaint);
      setUploadCaption('');
      onNotify('Evidence photograph uploaded.');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to upload image.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const isAdmin = user?.role === 'admin';
  const isAssignedOfficer = Boolean(
    user?.role === 'field_officer' &&
      complaint &&
      complaint.assignedOfficerId === user.id,
  );
  const canUpdateStatus = Boolean(
    complaint &&
      (isAdmin ||
        isAssignedOfficer ||
        (user?.role === 'field_officer' &&
          !complaint.assignedOfficerId &&
          complaint.departmentId === user.departmentId &&
          complaint.status === 'assigned')),
  );

  const allowedNextStatuses: ComplaintStatus[] = complaint
    ? Array.from(
        new Set<ComplaintStatus>([
          complaint.status,
          ...(isAdmin
            ? ALLOWED_STATUS_TRANSITIONS[complaint.status]
            : ALLOWED_STATUS_TRANSITIONS[complaint.status].filter(
                (s) => s === 'in_progress' || s === 'pending_verification',
              )),
        ]),
      )
    : [];

  return (
    <div className="space-y-6">
      {/* Lookup Bar */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-6">
        <h1 className="text-2xl font-bold text-[#0B192C]">Track a complaint</h1>
        <p className="mt-1 text-sm text-[#475569]">
          Enter a reference code to view transparent triage details, assignment status, evidence
          photos, and the full audit timeline.
        </p>
        <form onSubmit={handleSearch} className="mt-4 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={queryRef}
              onChange={(e) => setQueryRef(e.target.value)}
              placeholder="e.g., CP-2026-4821 or CP-DEMO-2026-1001"
              aria-label="Complaint reference code"
              className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8]"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
          >
            {loading ? 'Searching...' : 'Look Up Report'}
          </button>
        </form>
        <p className="mt-3 text-xs text-[#64748B]">
          Sample pilot references to preview:{' '}
          {['CP-DEMO-2026-1001', 'CP-DEMO-2026-1003', 'CP-DEMO-2026-1007'].map((ref, idx) => (
            <span key={ref}>
              {idx > 0 && ' · '}
              <button
                type="button"
                onClick={() => {
                  setQueryRef(ref);
                  onNavigate('track', ref);
                  void loadByRef(ref);
                }}
                className="font-mono text-[#1D4ED8] hover:underline"
              >
                {ref}
              </button>
            </span>
          ))}
        </p>
      </div>

      {error && (
        <div role="alert" className="p-4 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
          {error}
        </div>
      )}

      {complaint && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Primary Detail Column */}
          <div className="lg:col-span-8 space-y-6">
            <article className="bg-white border border-[#E2E8F0] rounded-lg p-6 sm:p-8 space-y-6">
              <div className="space-y-2 pb-5 border-b border-[#E2E8F0]">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B]">
                  <span className="font-mono font-medium text-[#0B192C]">{complaint.refCode}</span>
                  {complaint.isDemo && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#B45309]">Sample pilot record</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className={statusTextClass(complaint.status)}>
                    {STATUS_LABELS[complaint.status]}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={severityTextClass(complaint.severity)}>
                    {SEVERITY_LABELS[complaint.severity]} severity
                  </span>
                </div>
                <h2 className="text-xl sm:text-2xl font-bold text-[#0B192C] text-balance">
                  {complaint.title}
                </h2>
                <p className="text-xs text-[#64748B] flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>{CATEGORY_LABELS[complaint.category]}</span>
                  <span aria-hidden="true">·</span>
                  <span>{complaint.location.wardZone}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Logged {formatDateTime(complaint.createdAt)}</span>
                  {complaint.departmentName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{complaint.departmentName}</span>
                    </>
                  )}
                </p>
              </div>

              {complaint.status === 'duplicate_merged' && complaint.mergedIntoRefCode && (
                <div className="p-4 text-sm text-[#1E3A8A] bg-[#EFF6FF] border border-[#BFDBFE] rounded-md">
                  This report was confirmed as a duplicate of{' '}
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate('track', complaint.mergedIntoRefCode!);
                      void loadByRef(complaint.mergedIntoRefCode!);
                    }}
                    className="font-mono font-semibold underline"
                  >
                    {complaint.mergedIntoRefCode}
                  </button>
                  . Follow ongoing status updates on the primary reference.
                </div>
              )}

              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[#0B192C]">Description</h3>
                <p className="text-sm text-[#334155] leading-relaxed whitespace-pre-line">
                  {complaint.description}
                </p>
                {complaint.originalDescription && (
                  <div className="pt-3 border-t border-[#E2E8F0]">
                    <p className="text-xs font-medium text-[#64748B]">
                      Original submission ({complaint.originalLanguage})
                    </p>
                    <p className="mt-1 text-sm text-[#334155] leading-relaxed whitespace-pre-line">
                      {complaint.originalDescription}
                    </p>
                  </div>
                )}
              </div>

              {/* AI Triage Notes */}
              {(complaint.aiSummary || complaint.aiPredictedCategory) && (
                <div className="pt-5 border-t border-[#E2E8F0] space-y-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#0B192C]">AI triage analysis</h3>
                    {complaint.aiModelUsed && (
                      <span className="text-xs text-[#64748B]">
                        {complaint.aiModelUsed === 'sample-pilot-dataset'
                          ? 'Sample pilot annotation'
                          : `Assisted by ${complaint.aiModelUsed}`}
                      </span>
                    )}
                  </div>
                  {complaint.aiPredictedCategory && (
                    <p className="text-xs text-[#475569] tabular-nums">
                      Predicted category: <strong className="text-[#0F172A]">{CATEGORY_LABELS[complaint.aiPredictedCategory]}</strong>
                      {complaint.aiConfidence !== null
                        ? ` (${Math.round(complaint.aiConfidence * 100)}% confidence)`
                        : ''}
                      {complaint.aiManuallyCorrected ? ' · Manually corrected by reviewer' : ''}
                    </p>
                  )}
                  {complaint.aiSummary && (
                    <p className="text-sm text-[#334155] leading-relaxed">{complaint.aiSummary}</p>
                  )}
                  {complaint.aiVisualEvidence && (
                    <p className="text-xs text-[#475569] leading-relaxed">
                      <span className="font-medium text-[#0F172A]">Visual note:</span>{' '}
                      {complaint.aiVisualEvidence}
                    </p>
                  )}
                  {complaint.aiMissingInfo.length > 0 && (
                    <p className="text-xs text-[#64748B]">
                      <span className="font-medium text-[#475569]">Suggested follow-up details:</span>{' '}
                      {complaint.aiMissingInfo.join('; ')}
                    </p>
                  )}
                </div>
              )}

              {/* Evidence Photos */}
              <div className="pt-5 border-t border-[#E2E8F0] space-y-3">
                <h3 className="text-sm font-semibold text-[#0B192C]">
                  Evidence photographs ({complaint.images?.length ?? 0})
                </h3>
                {!complaint.images || complaint.images.length === 0 ? (
                  <p className="text-sm text-[#64748B]">No photographs attached yet.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {complaint.images.map((img) => (
                      <figure key={img.id} className="space-y-1.5">
                        <div className="aspect-[4/3] rounded-md overflow-hidden border border-[#E2E8F0]">
                          <SafeImage
                            src={img.url}
                            alt={img.caption || `${IMAGE_ROLE_LABELS[img.roleType]} photo`}
                            className="w-full h-full object-cover"
                            fallbackLabel={IMAGE_ROLE_LABELS[img.roleType]}
                            onClick={() =>
                              setLightboxUrl({
                                url: img.url,
                                caption: img.caption || IMAGE_ROLE_LABELS[img.roleType],
                              })
                            }
                          />
                        </div>
                        <figcaption className="text-xs text-[#475569] leading-snug">
                          <span className="font-medium text-[#0B192C]">
                            {IMAGE_ROLE_LABELS[img.roleType]}
                          </span>
                          {img.sizeBytes > 0 ? ` · ${formatBytes(img.sizeBytes)}` : ''}
                          {img.caption ? ` — ${img.caption}` : ''}
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                )}
              </div>

              {/* Status Timeline */}
              <div className="pt-5 border-t border-[#E2E8F0] space-y-4">
                <h3 className="text-sm font-semibold text-[#0B192C]">Status history</h3>
                <StatusTimeline entries={complaint.statusHistory ?? []} />
              </div>

              {/* Citizen Feedback Display or Form */}
              {complaint.feedback && (
                <div className="pt-5 border-t border-[#E2E8F0] space-y-2">
                  <h3 className="text-sm font-semibold text-[#0B192C]">Citizen verification</h3>
                  <p className="text-sm text-[#0F172A] tabular-nums">
                    Rating: <strong>{complaint.feedback.rating} / 5</strong> ·{' '}
                    {complaint.feedback.outcomeVerified
                      ? 'Outcome confirmed resolved'
                      : 'Flagged for additional follow-up'}
                  </p>
                  {complaint.feedback.comment && (
                    <p className="text-sm text-[#334155] leading-relaxed">
                      {complaint.feedback.comment}
                    </p>
                  )}
                </div>
              )}

              {complaint.canGiveFeedback && (
                <form
                  onSubmit={(e) => handleFeedbackSubmit(e, false)}
                  className="pt-5 border-t border-[#E2E8F0] space-y-4"
                >
                  <div>
                    <h3 className="text-base font-semibold text-[#0B192C]">
                      Verify resolution &amp; share feedback
                    </h3>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Confirm whether this issue has been satisfactorily resolved. Confirming closes
                      the report as Verified Closed.
                    </p>
                  </div>
                  <div className="flex items-center gap-1" role="group" aria-label="Satisfaction rating">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setRating(n)}
                        aria-label={`Rate ${n} out of 5`}
                        aria-pressed={rating === n}
                        className="p-1.5 text-[#D97706] hover:bg-[#FEF3C7] rounded"
                      >
                        <Star
                          className="w-5 h-5"
                          fill={n <= rating ? '#D97706' : 'none'}
                        />
                      </button>
                    ))}
                    <span className="ml-2 text-xs text-[#475569] tabular-nums">{rating} / 5</span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={outcomeVerified}
                      onChange={(e) => setOutcomeVerified(e.target.checked)}
                      className="h-4 w-4 rounded border-[#CBD5E1]"
                    />
                    <span>I confirm the reported problem has been resolved on site.</span>
                  </label>
                  <textarea
                    rows={3}
                    value={feedbackComment}
                    onChange={(e) => setFeedbackComment(e.target.value)}
                    placeholder="Optional notes on quality of work or remaining hazards..."
                    className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="submit"
                      disabled={submittingFb}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#15803D] hover:bg-[#166534] disabled:opacity-60 rounded-md whitespace-nowrap"
                    >
                      {submittingFb ? 'Saving...' : 'Confirm & Submit Feedback'}
                    </button>
                    <button
                      type="button"
                      disabled={submittingFb}
                      onClick={(e) => handleFeedbackSubmit(e as unknown as FormEvent, true)}
                      className="px-4 py-2 text-xs font-medium text-[#B91C1C] border border-[#FECACA] hover:bg-[#FEF2F2] disabled:opacity-60 rounded-md whitespace-nowrap"
                    >
                      Not fixed — request reopen
                    </button>
                  </div>
                </form>
              )}
            </article>

            {/* Inline Staff Update Controls */}
            {canUpdateStatus && (
              <section className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-[#0B192C]">Staff status &amp; evidence</h3>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => onNavigate('admin')}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                    >
                      Open full triage in Admin Console
                    </button>
                  )}
                </div>

                {actionError && (
                  <p className="p-3 text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
                    {actionError}
                  </p>
                )}

                <form onSubmit={handleStatusSubmit} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="detail-status" className="block text-xs font-medium text-[#0F172A] mb-1">
                        Status
                      </label>
                      <select
                        id="detail-status"
                        value={nextStatus}
                        onChange={(e) => setNextStatus(e.target.value as ComplaintStatus)}
                        className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md"
                      >
                        {allowedNextStatuses.map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABELS[s]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="inline-flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isInternalNote}
                          onChange={(e) => setIsInternalNote(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-[#CBD5E1]"
                        />
                        <span>Internal staff note only (hidden from citizen)</span>
                      </label>
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    value={statusNote}
                    onChange={(e) => setStatusNote(e.target.value)}
                    placeholder="Add progress note, crew arrival update, or verification remark..."
                    className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md"
                  />
                  <button
                    type="submit"
                    disabled={updatingStatus}
                    className="px-4 py-2 text-xs font-medium text-white bg-[#0B192C] hover:bg-[#10243E] disabled:opacity-60 rounded-md whitespace-nowrap"
                  >
                    {updatingStatus ? 'Updating...' : 'Save Status Update'}
                  </button>
                </form>

                {(isAdmin || isAssignedOfficer) && (
                  <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
                    <h4 className="text-xs font-semibold text-[#0B192C]">Upload before / after / resolution photo</h4>
                    <div className="flex flex-wrap items-center gap-3">
                      <select
                        value={uploadRole}
                        onChange={(e) => setUploadRole(e.target.value as ImageRole)}
                        aria-label="Evidence type"
                        className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                      >
                        <option value="before">Before work</option>
                        <option value="progress">Work in progress</option>
                        <option value="after">After work</option>
                        <option value="resolution">Resolution evidence</option>
                      </select>
                      <input
                        type="text"
                        value={uploadCaption}
                        onChange={(e) => setUploadCaption(e.target.value)}
                        placeholder="Short caption (optional)"
                        className="flex-1 min-w-[180px] px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                      />
                      <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0B192C] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] rounded-md cursor-pointer whitespace-nowrap">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{uploading ? 'Uploading...' : 'Choose photo'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          multiple
                          disabled={uploading}
                          onChange={handleEvidenceUpload}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>

          {/* Side Metadata Column */}
          <aside className="lg:col-span-4 space-y-6">
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-6">
              <PriorityBreakdownPanel
                breakdown={complaint.priorityBreakdown}
                verifiedByAdmin={complaint.priorityVerifiedByAdmin}
                compact
              />
            </div>

            <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-3">
              <h3 className="text-sm font-semibold text-[#0B192C]">Location</h3>
              <CivicMap
                markers={[
                  {
                    id: complaint.id,
                    refCode: complaint.refCode,
                    title: complaint.title,
                    category: complaint.category,
                    status: complaint.status,
                    priorityBand: complaint.priorityBand,
                    priorityScore: complaint.priorityScore,
                    latitude: complaint.location.latitude ?? complaint.location.approxLatitude,
                    longitude: complaint.location.longitude ?? complaint.location.approxLongitude,
                    wardZone: complaint.location.wardZone,
                    isDemo: complaint.isDemo,
                    isApproximate: complaint.location.isApproximateOnly,
                  },
                ]}
                className="h-[220px] w-full"
              />
              <dl className="space-y-1.5 text-xs text-[#475569]">
                <div>
                  <dt className="text-[#64748B]">Address</dt>
                  <dd className="text-[#0F172A]">{complaint.location.address}</dd>
                </div>
                {complaint.location.landmark && (
                  <div>
                    <dt className="text-[#64748B]">Landmark</dt>
                    <dd className="text-[#0F172A]">{complaint.location.landmark}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-[#64748B]">Context</dt>
                  <dd className="text-[#0F172A]">
                    {LOCATION_CONTEXT_LABELS[complaint.location.locationContext]}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B]">Coordinates</dt>
                  <dd className="font-mono tabular-nums text-[#0F172A]">
                    {(complaint.location.latitude ?? complaint.location.approxLatitude).toFixed(5)},{' '}
                    {(complaint.location.longitude ?? complaint.location.approxLongitude).toFixed(5)}
                    {complaint.location.isApproximateOnly ? ' (approx.)' : ''}
                  </dd>
                </div>
              </dl>
              <a
                href={`https://www.openstreetmap.org/?mlat=${encodeURIComponent(
                  String(complaint.location.latitude ?? complaint.location.approxLatitude),
                )}&mlon=${encodeURIComponent(
                  String(complaint.location.longitude ?? complaint.location.approxLongitude),
                )}#map=17/${encodeURIComponent(
                  String(complaint.location.latitude ?? complaint.location.approxLatitude),
                )}/${encodeURIComponent(
                  String(complaint.location.longitude ?? complaint.location.approxLongitude),
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                <span>Open in OpenStreetMap</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-2 text-xs text-[#475569]">
              <h3 className="text-sm font-semibold text-[#0B192C]">Assignment &amp; milestones</h3>
              <p>
                <span className="text-[#64748B]">Department:</span>{' '}
                {complaint.departmentName || 'Pending triage'}
              </p>
              <p>
                <span className="text-[#64748B]">Field officer:</span>{' '}
                {complaint.assignedOfficerName || 'Not yet assigned'}
              </p>
              {complaint.reporter && (
                <p>
                  <span className="text-[#64748B]">Reported by:</span> {complaint.reporter.fullName}
                  {complaint.reporter.email ? ` (${complaint.reporter.email})` : ''}
                </p>
              )}
              <p className="tabular-nums">
                <span className="text-[#64748B]">Acknowledged:</span>{' '}
                {formatDateTime(complaint.acknowledgedAt)}
              </p>
              <p className="tabular-nums">
                <span className="text-[#64748B]">Resolved:</span>{' '}
                {formatDateTime(complaint.resolvedAt)}
              </p>
              <p className="tabular-nums">
                <span className="text-[#64748B]">Verified closed:</span>{' '}
                {formatDateTime(complaint.verifiedClosedAt)}
              </p>
            </div>
          </aside>
        </div>
      )}

      {/* Photo Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-[#071222]/85 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Photo preview"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            className="max-w-3xl w-full bg-white rounded-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 flex items-center justify-between border-b border-[#E2E8F0]">
              <p className="text-xs font-medium text-[#0B192C] truncate">{lightboxUrl.caption}</p>
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                aria-label="Close photo preview"
                className="p-1 text-[#475569] hover:text-[#0B192C]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-[#0B192C] max-h-[75vh] flex items-center justify-center">
              <SafeImage
                src={lightboxUrl.url}
                alt={lightboxUrl.caption}
                className="max-h-[75vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
