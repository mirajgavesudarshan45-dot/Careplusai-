import { ROLE_LABELS, STATUS_LABELS } from '../shared/types.ts';
import type { StatusHistoryEntry, UserRole } from '../shared/types.ts';
import { formatDateTime, statusTextClass } from '../lib/format.ts';

export function StatusTimeline({ entries }: { entries: StatusHistoryEntry[] }) {
  if (entries.length === 0) {
    return <p className="text-sm text-[#64748B]">No status updates recorded yet.</p>;
  }

  return (
    <ol className="divide-y divide-[#E2E8F0]">
      {entries.map((entry, index) => {
        const roleLabel =
          (ROLE_LABELS as Record<string, string>)[entry.changedByRole as UserRole] ||
          entry.changedByRole;
        return (
          <li key={entry.id} className="py-3.5 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-2 text-sm">
                <span className="font-mono text-xs text-[#64748B] tabular-nums">
                  {String(index + 1).padStart(2, '0')}.
                </span>
                <span className={statusTextClass(entry.toStatus)}>
                  {STATUS_LABELS[entry.toStatus]}
                </span>
                {entry.fromStatus && entry.fromStatus !== entry.toStatus && (
                  <span className="text-xs text-[#64748B]">
                    from {STATUS_LABELS[entry.fromStatus]}
                  </span>
                )}
                {entry.isInternal && (
                  <span className="text-xs text-[#B45309] font-medium">· Internal note</span>
                )}
              </div>
              <time className="text-xs text-[#64748B] tabular-nums" dateTime={entry.createdAt}>
                {formatDateTime(entry.createdAt)}
              </time>
            </div>
            <p className="mt-1 pl-6 text-xs text-[#64748B]">
              {entry.changedByName} · {roleLabel}
            </p>
            {entry.note && (
              <p className="mt-1.5 pl-6 text-sm text-[#334155] leading-relaxed">{entry.note}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
