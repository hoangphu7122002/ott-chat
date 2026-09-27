import { describe, expect, it } from 'vitest';
import { fillGaps, utcDayRange } from './days';

describe('utcDayRange', () => {
  it('returns `days` UTC calendar days ending at the given instant, oldest first', () => {
    // 2026-02-03T15:00:00Z, 3 days → 2026-02-01, 02, 03
    const end = new Date('2026-02-03T15:00:00.000Z');

    expect(utcDayRange(3, end)).toEqual(['2026-02-01', '2026-02-02', '2026-02-03']);
  });
});

describe('fillGaps', () => {
  const end = new Date('2026-02-03T15:00:00.000Z');

  it('inserts a zero-count point for a day the server sent no row for', () => {
    // day 2 is missing — a gap, not a zero, until this fills it in.
    const points = [
      { day: '2026-02-01', count: 5 },
      { day: '2026-02-03', count: 7 },
    ];

    expect(fillGaps(points, 3, end)).toEqual([
      { day: '2026-02-01', count: 5 },
      { day: '2026-02-02', count: 0 },
      { day: '2026-02-03', count: 7 },
    ]);
  });

  it('is a no-op when the server already returned every day (T0 decision 1)', () => {
    const points = [
      { day: '2026-02-01', count: 5 },
      { day: '2026-02-02', count: 0 },
      { day: '2026-02-03', count: 7 },
    ];

    expect(fillGaps(points, 3, end)).toEqual(points);
  });
});
