import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculatePriority,
  classifyPriorityBand,
  PRIORITY_DISCLAIMER,
} from '../src/shared/priorityEngine.ts';

describe('Priority Engine', () => {
  it('computes exact weighted scores across all five factors', () => {
    const result = calculatePriority({
      category: 'pothole_road',
      severity: 'high', // 78 * 0.30 = 23.4
      safetyRisk: 'medium', // 55 * 0.30 = 16.5
      locationContext: 'main_arterial', // 85 * 0.15 = 12.8 (12.75 rounded to 1 decimal)
      nearbySameCategoryCount: 1,
      duplicateCount: 1, // 15 + 2*22 = 59; 59 * 0.15 = 8.9 (8.85 rounded)
      hoursPending: 84, // 50; 50 * 0.10 = 5.0
    });

    assert.equal(result.factors.length, 5);
    assert.equal(result.safetyFloorApplied, false);
    assert.equal(result.disclaimer, PRIORITY_DISCLAIMER);

    const byKey = new Map(result.factors.map((f) => [f.key, f]));
    assert.equal(byKey.get('severity')?.weightedScore, 23.4);
    assert.equal(byKey.get('safetyRisk')?.weightedScore, 16.5);
    assert.equal(byKey.get('locationContext')?.weightedScore, 12.8);
    assert.equal(byKey.get('recurrence')?.weightedScore, 8.9);
    assert.equal(byKey.get('timePending')?.weightedScore, 5);
    // 23.4 + 16.5 + 12.8 + 8.9 + 5.0 = 66.6 -> 67 (high)
    assert.equal(result.score, 67);
    assert.equal(result.band, 'high');
  });

  it('classifies priority bands accurately at boundary thresholds', () => {
    assert.equal(classifyPriorityBand(0), 'low');
    assert.equal(classifyPriorityBand(39), 'low');
    assert.equal(classifyPriorityBand(40), 'medium');
    assert.equal(classifyPriorityBand(64), 'medium');
    assert.equal(classifyPriorityBand(65), 'high');
    assert.equal(classifyPriorityBand(82), 'high');
    assert.equal(classifyPriorityBand(83), 'urgent');
    assert.equal(classifyPriorityBand(100), 'urgent');
  });

  it('applies the minimum safety floor of 70 for open manhole reports', () => {
    const result = calculatePriority({
      category: 'open_manhole',
      severity: 'low',
      safetyRisk: 'low',
      locationContext: 'low_traffic',
      nearbySameCategoryCount: 0,
      duplicateCount: 0,
      hoursPending: 0,
    });

    assert.equal(result.score, 70);
    assert.equal(result.band, 'high');
    assert.equal(result.safetyFloorApplied, true);
    assert.match(result.explanation, /open manhole/i);
  });

  it('does not flag safetyFloorApplied when an open manhole already scores >= 70', () => {
    const result = calculatePriority({
      category: 'open_manhole',
      severity: 'critical',
      safetyRisk: 'high',
      locationContext: 'school_hospital_zone',
      nearbySameCategoryCount: 2,
      duplicateCount: 1,
      hoursPending: 48,
    });

    assert.ok(result.score > 70);
    assert.equal(result.band, 'urgent');
    assert.equal(result.safetyFloorApplied, false);
  });

  it('caps time pending at 7 days (168 hours) and recurrence at 100', () => {
    const result = calculatePriority({
      category: 'garbage',
      severity: 'critical',
      safetyRisk: 'high',
      locationContext: 'school_hospital_zone',
      nearbySameCategoryCount: 50,
      duplicateCount: 50,
      hoursPending: 10_000,
    });

    const byKey = new Map(result.factors.map((f) => [f.key, f]));
    assert.equal(byKey.get('recurrence')?.rawScore, 100);
    assert.equal(byKey.get('timePending')?.rawScore, 100);
    assert.ok(result.score <= 100);
    assert.equal(result.band, 'urgent');
  });

  it('safely clamps negative, NaN, and Infinity numeric inputs', () => {
    const result = calculatePriority({
      category: 'streetlight',
      severity: 'low',
      safetyRisk: 'low',
      locationContext: 'low_traffic',
      nearbySameCategoryCount: -10,
      duplicateCount: -3,
      hoursPending: Number.NaN,
    });

    const byKey = new Map(result.factors.map((f) => [f.key, f]));
    assert.equal(byKey.get('recurrence')?.rawScore, 15);
    assert.equal(byKey.get('timePending')?.rawScore, 0);
    assert.ok(result.score >= 0 && result.score <= 100);
    assert.equal(result.band, 'low');

    const infResult = calculatePriority({
      category: 'streetlight',
      severity: 'low',
      safetyRisk: 'low',
      locationContext: 'low_traffic',
      hoursPending: Number.POSITIVE_INFINITY,
    });
    assert.equal(infResult.factors.find((f) => f.key === 'timePending')?.rawScore, 0);
  });
});
