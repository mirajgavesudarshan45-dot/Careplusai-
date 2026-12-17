import { useEffect, useState } from 'react';
import {
  CATEGORY_LABELS,
  CATEGORY_SHORT_LABELS,
  COMPLAINT_STATUSES,
  ISSUE_CATEGORIES,
  PRIORITY_BAND_LABELS,
  PRIORITY_BANDS,
  STATUS_LABELS,
} from '../shared/types.ts';
import type { DataScope, PublicComplaintPin } from '../shared/types.ts';
import { apiRequest } from '../lib/api.ts';
import { formatDate, priorityTextClass, statusTextClass } from '../lib/format.ts';
import { CivicMap } from '../components/CivicMap.tsx';
import type { AppRoute } from '../components/WorkspaceLayout.tsx';

interface PublicMapPageProps {
  onNavigate: (route: AppRoute, param?: string) => void;
}

export function PublicMapPage({ onNavigate }: PublicMapPageProps) {
  const [scope, setScope] = useState<DataScope>('all');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [showHotspots, setShowHotspots] = useState(true);
  const [pins, setPins] = useState<PublicComplaintPin[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRef, setSelectedRef] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams({ scope });
    if (category) params.set('category', category);
    if (status) params.set('status', status);
    if (priority) params.set('priority', priority);

    apiRequest<{ pins: PublicComplaintPin[] }>(`/api/complaints/public?${params.toString()}`)
      .then((res) => {
        if (active) setPins(res.pins);
      })
      .catch(() => {
        if (active) setPins([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scope, category, status, priority]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0B192C]">Interactive complaint map</h1>
          <p className="mt-1 text-sm text-[#475569]">
            Explore reported issues and density hotspots on OpenStreetMap. Reporter identities are
            hidden and private pins are rounded to ~110 m.
          </p>
        </div>

        <div className="inline-flex items-center p-1 bg-[#E8EEF5] rounded-md" role="group" aria-label="Dataset scope">
          {(
            [
              { id: 'live', label: 'Live only' },
              { id: 'demo', label: 'Sample pilot' },
              { id: 'all', label: 'Combined' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setScope(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap ${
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

      {/* Filters */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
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
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="Filter by status"
            className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
          >
            <option value="">All statuses</option>
            {COMPLAINT_STATUSES.filter((s) => s !== 'rejected' && s !== 'duplicate_merged').map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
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

        <div className="flex flex-wrap items-center gap-4 text-xs text-[#475569]">
          <label className="inline-flex items-center gap-2 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={showHotspots}
              onChange={(e) => setShowHotspots(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-[#CBD5E1]"
            />
            <span>Show hotspot rings</span>
          </label>
          <span className="tabular-nums text-[#64748B]">
            {loading ? 'Loading...' : `${pins.length} pin${pins.length === 1 ? '' : 's'} shown`}
          </span>
        </div>
      </div>

      {/* Text + SVG legend (never hue-only) */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[#475569]">
        {[
          { color: '#B91C1C', label: 'Urgent (suggested)' },
          { color: '#D97706', label: 'High priority' },
          { color: '#1D4ED8', label: 'Medium priority' },
          { color: '#475569', label: 'Low priority' },
          { color: '#15803D', label: 'Resolved / verified' },
        ].map((item) => (
          <span key={item.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <circle cx="5" cy="5" r="4" fill={item.color} />
            </svg>
            <span>{item.label}</span>
          </span>
        ))}
      </div>

      {/* Map + List Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8">
          <CivicMap
            markers={pins}
            className="h-[520px] w-full"
            showHotspots={showHotspots}
            selectedRefCode={selectedRef}
            onSelectMarker={(ref) => onNavigate('track', ref)}
          />
        </div>

        <div className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-lg max-h-[520px] overflow-y-auto">
          <div className="px-4 py-3 border-b border-[#E2E8F0] sticky top-0 bg-white">
            <h2 className="text-sm font-semibold text-[#0B192C]">Reports in view</h2>
          </div>
          {pins.length === 0 ? (
            <p className="p-6 text-sm text-[#64748B]">
              {scope === 'live'
                ? 'No live reports match these filters yet. Switch to Sample pilot or submit a report.'
                : 'No reports match these filters.'}
            </p>
          ) : (
            <ul className="divide-y divide-[#E2E8F0]">
              {pins.map((pin) => (
                <li key={pin.id}>
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedRef(pin.refCode)}
                    onMouseLeave={() => setSelectedRef(null)}
                    onClick={() => onNavigate('track', pin.refCode)}
                    className={`w-full text-left px-4 py-3 hover:bg-[#F8FAFC] transition-colors space-y-1 ${
                      selectedRef === pin.refCode ? 'bg-[#EFF6FF]' : ''
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2 text-[11px] text-[#64748B]">
                      <span className="font-mono text-[#0B192C]">
                        {pin.refCode}
                        {pin.isDemo ? ' · Sample' : ''}
                      </span>
                      <span className="tabular-nums">{formatDate(pin.createdAt)}</span>
                    </div>
                    <p className="text-xs font-medium text-[#0F172A] leading-snug line-clamp-2">
                      {pin.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-1.5 text-[11px]">
                      <span className={statusTextClass(pin.status)}>{STATUS_LABELS[pin.status]}</span>
                      <span className="text-[#94A3B8]" aria-hidden="true">·</span>
                      <span className={priorityTextClass(pin.priorityBand)}>
                        {PRIORITY_BAND_LABELS[pin.priorityBand]}
                      </span>
                      <span className="text-[#94A3B8]" aria-hidden="true">·</span>
                      <span className="text-[#64748B]">{CATEGORY_SHORT_LABELS[pin.category]}</span>
                    </div>
                    <p className="text-[11px] text-[#64748B] truncate">{pin.areaLabel}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
