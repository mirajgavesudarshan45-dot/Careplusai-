import { PRIORITY_BAND_LABELS } from '../shared/types.ts';
import type { PriorityBreakdown } from '../shared/types.ts';
import { priorityHex, priorityTextClass } from '../lib/format.ts';

interface Props {
  breakdown: PriorityBreakdown;
  verifiedByAdmin?: boolean;
  compact?: boolean;
}

export function PriorityBreakdownPanel({ breakdown, verifiedByAdmin, compact = false }: Props) {
  const barColor = priorityHex(breakdown.band);

  return (
    <div className={compact ? 'space-y-4' : 'space-y-5'}>
      <div className="flex flex-wrap items-baseline justify-between gap-4 pb-3 border-b border-[#E2E8F0]">
        <div>
          <p className="text-xs text-[#64748B]">
            {verifiedByAdmin ? 'Verified triage priority' : 'Suggested triage priority'}
          </p>
          <p className={`mt-0.5 text-base ${priorityTextClass(breakdown.band)}`}>
            {PRIORITY_BAND_LABELS[breakdown.band]}
          </p>
        </div>
        <div className="text-right">
          <span className="font-mono text-2xl font-semibold tabular-nums text-[#0B192C]">
            {breakdown.score}
          </span>
          <span className="font-mono text-sm text-[#64748B]"> / 100</span>
        </div>
      </div>

      <p className="text-sm text-[#334155] leading-relaxed">{breakdown.explanation}</p>

      <div className="space-y-3">
        {breakdown.factors.map((factor) => {
          const width = Math.max(0, Math.min(100, factor.rawScore));
          return (
            <div key={factor.key} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className="font-medium text-[#0F172A]">
                  {factor.label}{' '}
                  <span className="text-[#64748B] font-normal tabular-nums">
                    ({Math.round(factor.weight * 100)}% weight)
                  </span>
                </span>
                <span className="font-mono tabular-nums text-[#334155] shrink-0">
                  +{factor.weightedScore.toFixed(1)} pts
                </span>
              </div>
              <div className="w-full h-1.5 bg-[#E2E8F0] rounded-xs overflow-hidden" aria-hidden="true">
                <svg className="w-full h-full block" viewBox="0 0 100 6" preserveAspectRatio="none">
                  <rect x="0" y="0" width={width} height="6" fill={barColor} />
                </svg>
              </div>
              {!compact && <p className="text-xs text-[#64748B]">{factor.detail}</p>}
            </div>
          );
        })}
      </div>

      <p className="pt-3 border-t border-[#E2E8F0] text-xs text-[#475569] leading-relaxed">
        {breakdown.disclaimer}
      </p>
    </div>
  );
}
