import { describe, expect, it } from 'vitest';
import { daysInRange, defaultRange, fillGaps } from '@analytics/domain/daily-series.js';

describe('daysInRange', () => {
  it('lists every UTC day from `from` to `to`, inclusive', () => {
    expect(daysInRange({ from: '2026-09-25', to: '2026-09-28' })).toEqual([
      '2026-09-25',
      '2026-09-26',
      '2026-09-27',
      '2026-09-28',
    ]);
  });

  it('is a single day when `from` equals `to`', () => {
    expect(daysInRange({ from: '2026-09-25', to: '2026-09-25' })).toEqual(['2026-09-25']);
  });

  it('crosses a month boundary without losing or repeating a day', () => {
    expect(daysInRange({ from: '2026-01-30', to: '2026-02-02' })).toEqual([
      '2026-01-30',
      '2026-01-31',
      '2026-02-01',
      '2026-02-02',
    ]);
  });
});

describe('fillGaps', () => {
  const range = { from: '2026-09-25', to: '2026-09-27' };

  it('fills a day with no row as count 0 (FR-6 — a gap is not a zero, but the client sees one either way)', () => {
    expect(fillGaps(range, [{ day: '2026-09-25', count: 5 }])).toEqual([
      { day: '2026-09-25', count: 5 },
      { day: '2026-09-26', count: 0 },
      { day: '2026-09-27', count: 0 },
    ]);
  });

  it('returns exactly one point per day in range, in order, even with no rows at all', () => {
    expect(fillGaps(range, [])).toEqual([
      { day: '2026-09-25', count: 0 },
      { day: '2026-09-26', count: 0 },
      { day: '2026-09-27', count: 0 },
    ]);
  });

  it('is a no-op when every day already has a row', () => {
    const points = [
      { day: '2026-09-25', count: 1 },
      { day: '2026-09-26', count: 2 },
      { day: '2026-09-27', count: 3 },
    ];
    expect(fillGaps(range, points)).toEqual(points);
  });

  it('ignores a point outside the range rather than inserting a fourth day', () => {
    const result = fillGaps(range, [{ day: '2026-10-01', count: 9 }]);
    expect(result).toHaveLength(3);
    expect(result.every((point) => point.count === 0)).toBe(true);
  });
});

describe('defaultRange', () => {
  it('spans the last 30 UTC days, inclusive of today (FR-6.1: "a chart over the last 30 days")', () => {
    const range = defaultRange(new Date('2026-09-27T15:30:00.000Z'));
    expect(range).toEqual({ from: '2026-08-29', to: '2026-09-27' });
    expect(daysInRange(range)).toHaveLength(30);
  });

  it('accepts a different window length', () => {
    const range = defaultRange(new Date('2026-09-27T00:00:00.000Z'), 7);
    expect(range).toEqual({ from: '2026-09-21', to: '2026-09-27' });
  });
});
