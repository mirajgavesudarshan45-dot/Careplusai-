import type { ComplaintStatus, PriorityBand, Severity } from '../shared/types.ts';

export const HERO_IMAGE_URL = '/src/assets/images/hero_civic_street_1797484063858.jpg';

export const DEFAULT_PILOT_CENTER: [number, number] = [18.5302, 73.8565];

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  if (ms < 60_000) return 'Just now';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days}d ago`;
  return formatDate(iso);
}

export function formatDurationHours(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return 'No data yet';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 24) return `${hours.toFixed(1)} hrs`;
  const days = Math.floor(hours / 24);
  const rem = Math.round(hours % 24);
  return rem > 0 ? `${days}d ${rem}h` : `${days}d`;
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'No data yet';
  return `${Math.round(value)}%`;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function priorityTextClass(band: PriorityBand): string {
  switch (band) {
    case 'urgent':
      return 'text-[#B91C1C] font-semibold';
    case 'high':
      return 'text-[#B45309] font-semibold';
    case 'medium':
      return 'text-[#1D4ED8] font-medium';
    case 'low':
      return 'text-[#475569] font-medium';
  }
}

export function priorityHex(band: PriorityBand): string {
  switch (band) {
    case 'urgent':
      return '#B91C1C';
    case 'high':
      return '#D97706';
    case 'medium':
      return '#1D4ED8';
    case 'low':
      return '#475569';
  }
}

export function statusTextClass(status: ComplaintStatus): string {
  switch (status) {
    case 'verified_closed':
    case 'resolved':
      return 'text-[#15803D] font-medium';
    case 'pending_verification':
      return 'text-[#0F766E] font-medium';
    case 'in_progress':
    case 'assigned':
      return 'text-[#1D4ED8] font-medium';
    case 'under_review':
      return 'text-[#B45309] font-medium';
    case 'rejected':
    case 'duplicate_merged':
      return 'text-[#64748B] font-medium';
    case 'submitted':
    default:
      return 'text-[#0F172A] font-medium';
  }
}

export function severityTextClass(severity: Severity): string {
  switch (severity) {
    case 'critical':
      return 'text-[#B91C1C] font-semibold';
    case 'high':
      return 'text-[#B45309] font-semibold';
    case 'medium':
      return 'text-[#1E40AF] font-medium';
    case 'low':
      return 'text-[#475569] font-medium';
  }
}

export function statusMarkerHex(status: ComplaintStatus, band: PriorityBand): string {
  if (status === 'resolved' || status === 'verified_closed') return '#15803D';
  return priorityHex(band);
}

export function formatAuditAction(action: string): string {
  return action
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}
