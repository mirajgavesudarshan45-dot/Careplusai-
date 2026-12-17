import {
  CATEGORY_SHORT_LABELS,
  PRIORITY_BAND_LABELS,
  STATUS_LABELS,
} from '../shared/types.ts';
import type { ComplaintRecord } from '../shared/types.ts';
import { formatDate, priorityTextClass, statusTextClass } from '../lib/format.ts';

interface ComplaintTableProps {
  complaints: ComplaintRecord[];
  onSelect: (complaint: ComplaintRecord) => void;
  showDepartment?: boolean;
  showOfficer?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
}

export function ComplaintTable({
  complaints,
  onSelect,
  showDepartment = false,
  showOfficer = false,
  emptyTitle = 'No reports match these filters',
  emptyDescription = 'Adjust the active filters or switch between live and sample pilot records.',
  emptyActionLabel,
  onEmptyAction,
}: ComplaintTableProps) {
  if (complaints.length === 0) {
    return (
      <div className="bg-white border border-[#E2E8F0] rounded-lg px-6 py-12 text-center">
        <h3 className="text-base font-semibold text-[#0B192C]">{emptyTitle}</h3>
        <p className="mt-1.5 text-sm text-[#64748B] max-w-md mx-auto">{emptyDescription}</p>
        {emptyActionLabel && onEmptyAction && (
          <button
            type="button"
            onClick={onEmptyAction}
            className="mt-5 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap"
          >
            {emptyActionLabel}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
      {/* Desktop table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#475569]">
              <th className="py-3 px-4 whitespace-nowrap">Reference</th>
              <th className="py-3 px-4">Issue &amp; Location</th>
              <th className="py-3 px-4 whitespace-nowrap">Priority</th>
              <th className="py-3 px-4 whitespace-nowrap">Status</th>
              {showDepartment && <th className="py-3 px-4 whitespace-nowrap">Department</th>}
              {showOfficer && <th className="py-3 px-4 whitespace-nowrap">Assignee</th>}
              <th className="py-3 px-4 text-right whitespace-nowrap">Logged</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0] text-sm">
            {complaints.map((item) => (
              <tr
                key={item.id}
                onClick={() => onSelect(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(item);
                  }
                }}
                tabIndex={0}
                className="hover:bg-[#F8FAFC] focus-visible:bg-[#EFF6FF] focus-visible:outline-none transition-colors cursor-pointer"
              >
                <td className="py-3 px-4 align-top whitespace-nowrap">
                  <div className="font-mono text-xs font-medium text-[#0B192C] tabular-nums">
                    {item.refCode}
                  </div>
                  {item.isDemo && (
                    <div className="text-[11px] text-[#64748B] mt-0.5">Sample pilot</div>
                  )}
                </td>
                <td className="py-3 px-4 align-top max-w-[420px]">
                  <div className="font-medium text-[#0F172A] leading-snug line-clamp-1">
                    {item.title}
                  </div>
                  <div className="mt-0.5 text-xs text-[#64748B] flex flex-wrap items-center gap-x-1.5">
                    <span>{CATEGORY_SHORT_LABELS[item.category]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[220px]">{item.location.wardZone}</span>
                    {item.duplicateCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">+{item.duplicateCount} linked</span>
                      </>
                    )}
                  </div>
                </td>
                <td className="py-3 px-4 align-top whitespace-nowrap">
                  <div className={`text-xs ${priorityTextClass(item.priorityBand)}`}>
                    {PRIORITY_BAND_LABELS[item.priorityBand]}
                  </div>
                  <div className="font-mono text-[11px] text-[#64748B] tabular-nums mt-0.5">
                    {item.priorityScore} / 100
                    {item.priorityVerifiedByAdmin ? ' · Verified' : ''}
                  </div>
                </td>
                <td className="py-3 px-4 align-top whitespace-nowrap text-xs">
                  <span className={statusTextClass(item.status)}>{STATUS_LABELS[item.status]}</span>
                </td>
                {showDepartment && (
                  <td className="py-3 px-4 align-top text-xs text-[#334155] whitespace-nowrap">
                    {item.departmentName || 'Unassigned'}
                  </td>
                )}
                {showOfficer && (
                  <td className="py-3 px-4 align-top text-xs text-[#334155] whitespace-nowrap">
                    {item.assignedOfficerName || '—'}
                  </td>
                )}
                <td className="py-3 px-4 align-top text-right text-xs text-[#64748B] tabular-nums whitespace-nowrap">
                  {formatDate(item.createdAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile list */}
      <ul className="md:hidden divide-y divide-[#E2E8F0]">
        {complaints.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onSelect(item)}
              className="w-full text-left px-4 py-3.5 hover:bg-[#F8FAFC] transition-colors space-y-1.5"
            >
              <div className="flex items-baseline justify-between gap-2 text-xs text-[#64748B]">
                <span className="font-mono text-[#0B192C] tabular-nums">
                  {item.refCode}
                  {item.isDemo ? ' · Sample' : ''}
                </span>
                <span className="tabular-nums">{formatDate(item.createdAt)}</span>
              </div>
              <p className="text-sm font-medium text-[#0F172A] leading-snug">{item.title}</p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className={statusTextClass(item.status)}>{STATUS_LABELS[item.status]}</span>
                <span className="text-[#94A3B8]" aria-hidden="true">·</span>
                <span className={priorityTextClass(item.priorityBand)}>
                  {PRIORITY_BAND_LABELS[item.priorityBand]} ({item.priorityScore})
                </span>
                <span className="text-[#94A3B8]" aria-hidden="true">·</span>
                <span className="text-[#64748B]">{CATEGORY_SHORT_LABELS[item.category]}</span>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
