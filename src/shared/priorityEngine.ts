import type {
  IssueCategory,
  LocationContext,
  PriorityBand,
  PriorityBreakdown,
  PriorityFactor,
  SafetyRisk,
  Severity,
} from './types.ts';

export const PRIORITY_DISCLAIMER =
  'Suggested priority for triage review only — not an official emergency classification. For immediate life-safety hazards, contact local emergency services (112).';

const SEVERITY_SCORES: Record<Severity, number> = {
  low: 25,
  medium: 50,
  high: 78,
  critical: 100,
};

const SAFETY_RISK_SCORES: Record<SafetyRisk, number> = {
  low: 20,
  medium: 55,
  high: 95,
};

const LOCATION_CONTEXT_SCORES: Record<LocationContext, number> = {
  low_traffic: 25,
  residential: 50,
  commercial: 70,
  main_arterial: 85,
  school_hospital_zone: 100,
};

const WEIGHTS = {
  severity: 0.3,
  safetyRisk: 0.3,
  locationContext: 0.15,
  recurrence: 0.15,
  timePending: 0.1,
} as const;

export interface PriorityInput {
  category: IssueCategory;
  severity: Severity;
  safetyRisk: SafetyRisk;
  locationContext: LocationContext;
  nearbySameCategoryCount?: number;
  duplicateCount?: number;
  hoursPending?: number;
}

export function classifyPriorityBand(score: number): PriorityBand {
  if (score >= 83) return 'urgent';
  if (score >= 65) return 'high';
  if (score >= 40) return 'medium';
  return 'low';
}

export function calculatePriority(input: PriorityInput): PriorityBreakdown {
  const nearby = Math.max(0, Math.floor(input.nearbySameCategoryCount ?? 0));
  const dupes = Math.max(0, Math.floor(input.duplicateCount ?? 0));
  const hours = Math.max(0, Number.isFinite(input.hoursPending ?? 0) ? (input.hoursPending ?? 0) : 0);

  const severityRaw = SEVERITY_SCORES[input.severity];
  const safetyRaw = SAFETY_RISK_SCORES[input.safetyRisk];
  const locationRaw = LOCATION_CONTEXT_SCORES[input.locationContext];
  const recurrenceEvents = nearby + dupes;
  const recurrenceRaw = Math.min(100, 15 + recurrenceEvents * 22);
  // Scales linearly over 7 days (168 hours) and caps at 100.
  const timePendingRaw = Math.min(100, Math.round((hours / 168) * 100));

  const factors: PriorityFactor[] = [
    {
      key: 'severity',
      label: 'Issue severity',
      weight: WEIGHTS.severity,
      rawScore: severityRaw,
      weightedScore: round1(severityRaw * WEIGHTS.severity),
      detail: `Assessed as ${input.severity} severity.`,
    },
    {
      key: 'safetyRisk',
      label: 'Public safety risk',
      weight: WEIGHTS.safetyRisk,
      rawScore: safetyRaw,
      weightedScore: round1(safetyRaw * WEIGHTS.safetyRisk),
      detail: `Rated ${input.safetyRisk} risk to pedestrians, cyclists, or motorists.`,
    },
    {
      key: 'locationContext',
      label: 'Location context',
      weight: WEIGHTS.locationContext,
      rawScore: locationRaw,
      weightedScore: round1(locationRaw * WEIGHTS.locationContext),
      detail: describeLocation(input.locationContext),
    },
    {
      key: 'recurrence',
      label: 'Recurrence & related reports',
      weight: WEIGHTS.recurrence,
      rawScore: recurrenceRaw,
      weightedScore: round1(recurrenceRaw * WEIGHTS.recurrence),
      detail:
        recurrenceEvents === 0
          ? 'No prior related reports logged in this immediate area.'
          : `${nearby} nearby same-category and ${dupes} linked duplicate report(s).`,
    },
    {
      key: 'timePending',
      label: 'Time pending',
      weight: WEIGHTS.timePending,
      rawScore: timePendingRaw,
      weightedScore: round1(timePendingRaw * WEIGHTS.timePending),
      detail: hours < 1 ? 'Newly submitted (under 1 hour).' : `Open for ${Math.round(hours)} hour(s) (7-day cap).`,
    },
  ];

  let score = Math.round(factors.reduce((sum, f) => sum + f.weightedScore, 0));
  let safetyFloorApplied = false;

  // Exposed open manholes carry elevated pedestrian fall risk even when first reported.
  if (input.category === 'open_manhole' && score < 70) {
    score = 70;
    safetyFloorApplied = true;
  }

  score = Math.max(0, Math.min(100, score));
  const band = classifyPriorityBand(score);

  const topFactors = [...factors]
    .sort((a, b) => b.weightedScore - a.weightedScore)
    .slice(0, 2)
    .map((f) => f.label.toLowerCase());

  const explanation = safetyFloorApplied
    ? `Scored ${score}/100 (minimum review floor applied for exposed open manhole hazards). Primary drivers: ${topFactors.join(' and ')}.`
    : `Scored ${score}/100 from weighted triage factors. Primary drivers: ${topFactors.join(' and ')}.`;

  return {
    score,
    band,
    factors,
    safetyFloorApplied,
    explanation,
    disclaimer: PRIORITY_DISCLAIMER,
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function describeLocation(context: LocationContext): string {
  switch (context) {
    case 'school_hospital_zone':
      return 'Near a school, clinic, or high-sensitivity crossing.';
    case 'main_arterial':
      return 'Along a main road or primary transit corridor.';
    case 'commercial':
      return 'Inside a market, canteen, or busy gathering area.';
    case 'residential':
      return 'On a residential street or hostel lane.';
    case 'low_traffic':
      return 'Low-traffic side lane or perimeter edge.';
  }
}
