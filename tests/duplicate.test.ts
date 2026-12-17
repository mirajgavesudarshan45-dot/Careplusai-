import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeDuplicateScore,
  cosineSimilarity,
  haversineMeters,
  jaccardSimilarity,
  roundCoordinateForPrivacy,
  tokenizeLexical,
} from '../src/shared/similarity.ts';

describe('Similarity & Duplicate Detection Helpers', () => {
  it('calculates haversine distance accurately in meters', () => {
    assert.equal(haversineMeters(18.5293, 73.8562, 18.5293, 73.8562), 0);
    // ~31 m between CP-DEMO-2026-1001 and CP-DEMO-2026-1002
    const near = haversineMeters(18.5293, 73.8562, 18.5295, 73.8564);
    assert.ok(near >= 25 && near <= 38, `expected ~31m, got ${near}`);
    // ~118 km between Pune and Mumbai
    const far = haversineMeters(18.5204, 73.8567, 19.076, 72.8777);
    assert.ok(far > 110_000 && far < 130_000, `expected ~120km, got ${far}`);
  });

  it('computes cosine similarity and handles edge cases safely', () => {
    assert.ok(Math.abs(cosineSimilarity([1, 2, 3], [2, 4, 6]) - 1) < 1e-9);
    assert.equal(cosineSimilarity([1, 0, 0], [0, 1, 0]), 0);
    assert.ok(Math.abs(cosineSimilarity([1, -1], [-1, 1]) + 1) < 1e-9);
    assert.equal(cosineSimilarity([], []), 0);
    assert.equal(cosineSimilarity([1, 2], [1, 2, 3]), 0);
    assert.equal(cosineSimilarity([0, 0, 0], [1, 2, 3]), 0);
  });

  it('tokenizes text stripping punctuation and stop words including Hindi transliteration', () => {
    const tokens = tokenizeLexical('The pothole near the road hai bahut deep!');
    assert.equal(tokens.has('pothole'), true);
    assert.equal(tokens.has('deep'), true);
    assert.equal(tokens.has('the'), false);
    assert.equal(tokens.has('road'), false);
    assert.equal(tokens.has('hai'), false);
  });

  it('computes Jaccard lexical similarity', () => {
    assert.equal(jaccardSimilarity('pothole clinic gate', 'pothole clinic gate'), 1);
    assert.equal(jaccardSimilarity('pothole asphalt', 'streetlamp electrical'), 0);
    assert.equal(jaccardSimilarity('the and for', 'near from'), 0);
    const partial = jaccardSimilarity(
      'broken water valve hostel block',
      'leaking water valve hostel entrance',
    );
    assert.ok(partial > 0.3 && partial < 0.7, `expected partial overlap, got ${partial}`);
  });

  it('scores duplicate candidates using embedding_geo when embeddings are available', () => {
    const match = computeDuplicateScore({
      distanceMeters: 40,
      sameCategory: true,
      semanticSimilarity: 0.88,
      lexicalSimilarity: 0.1,
    });
    assert.equal(match.method, 'embedding_geo');
    assert.equal(match.isCandidate, true);
    assert.ok(match.combinedScore > 0.8);

    const distant = computeDuplicateScore({
      distanceMeters: 750,
      sameCategory: true,
      semanticSimilarity: 0.92,
      lexicalSimilarity: 0.9,
    });
    assert.equal(distant.method, 'embedding_geo');
    assert.equal(distant.isCandidate, false);
  });

  it('scores duplicate candidates using proximity_lexical when embeddings are absent', () => {
    const sameNearby = computeDuplicateScore({
      distanceMeters: 90,
      sameCategory: true,
      semanticSimilarity: null,
      lexicalSimilarity: 0.1,
    });
    assert.equal(sameNearby.method, 'proximity_lexical');
    assert.equal(sameNearby.isCandidate, true);

    const diffCategoryLowOverlap = computeDuplicateScore({
      distanceMeters: 250,
      sameCategory: false,
      semanticSimilarity: null,
      lexicalSimilarity: 0.05,
    });
    assert.equal(diffCategoryLowOverlap.method, 'proximity_lexical');
    assert.equal(diffCategoryLowOverlap.isCandidate, false);
  });

  it('rounds coordinates to 3 decimal places (~110m) for public privacy', () => {
    assert.equal(roundCoordinateForPrivacy(18.529349), 18.529);
    assert.equal(roundCoordinateForPrivacy(73.856891), 73.857);
  });
});
