const EARTH_RADIUS_METERS = 6371000;

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0 || !Number.isFinite(denom)) return 0;
  return Math.max(-1, Math.min(1, dot / denom));
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'near', 'from', 'that', 'this', 'there', 'have', 'has', 'been',
  'very', 'here', 'into', 'onto', 'over', 'under', 'around', 'please', 'issue', 'problem',
  'report', 'since', 'today', 'road', 'area', 'side', 'also', 'some', 'more', 'much', 'not',
  'are', 'was', 'were', 'hai', 'hain', 'mein', 'ke', 'ki', 'ka', 'par', 'bahut', 'paas',
]);

export function tokenizeLexical(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
  return new Set(tokens);
}

export function jaccardSimilarity(textA: string, textB: string): number {
  const setA = tokenizeLexical(textA);
  const setB = tokenizeLexical(textB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface DuplicateScoreInput {
  distanceMeters: number;
  sameCategory: boolean;
  semanticSimilarity: number | null;
  lexicalSimilarity: number;
}

export interface DuplicateScoreResult {
  combinedScore: number;
  method: 'embedding_geo' | 'proximity_lexical';
  isCandidate: boolean;
}

export function computeDuplicateScore(input: DuplicateScoreInput): DuplicateScoreResult {
  const { distanceMeters, sameCategory, semanticSimilarity, lexicalSimilarity } = input;
  // Spatial closeness decays smoothly to 0 at 600 meters.
  const geoScore = distanceMeters <= 25 ? 1 : Math.max(0, 1 - distanceMeters / 600);
  const categoryScore = sameCategory ? 1 : 0;

  if (semanticSimilarity !== null && Number.isFinite(semanticSimilarity)) {
    const clampedSemantic = Math.max(0, Math.min(1, semanticSimilarity));
    const combined = clampedSemantic * 0.55 + geoScore * 0.3 + categoryScore * 0.15;
    const rounded = Math.round(combined * 1000) / 1000;
    const isCandidate =
      (distanceMeters <= 500 && rounded >= 0.62) ||
      (sameCategory && distanceMeters <= 120 && clampedSemantic >= 0.55);
    return { combinedScore: rounded, method: 'embedding_geo', isCandidate };
  }

  const clampedLexical = Math.max(0, Math.min(1, lexicalSimilarity));
  const combined = geoScore * 0.5 + categoryScore * 0.3 + clampedLexical * 0.2;
  const rounded = Math.round(combined * 1000) / 1000;
  const isCandidate =
    (sameCategory && distanceMeters <= 180) ||
    (distanceMeters <= 350 && clampedLexical >= 0.28 && rounded >= 0.52);
  return { combinedScore: rounded, method: 'proximity_lexical', isCandidate };
}

/**
 * Rounds coordinates to ~110m precision (3 decimal places) for privacy-conscious
 * public map display when a reporter prefers not to share their exact pin publicly.
 */
export function roundCoordinateForPrivacy(value: number): number {
  return Math.round(value * 1000) / 1000;
}
