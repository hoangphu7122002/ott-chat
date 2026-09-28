import { describe, expect, it } from 'vitest';
import { peakOf, percentChange, previousTotals, splitWindows, totalOf } from './series';

const day = (d: string, count: number) => ({ day: d, count });

describe('splitWindows', () => {
  it('takes the window on screen off the end and the comparison off the front', () => {
    const points = [day('2026-02-01', 1), day('2026-02-02', 2), day('2026-02-03', 3), day('2026-02-04', 4)];

    expect(splitWindows(points, 2)).toEqual({
      points: [day('2026-02-03', 3), day('2026-02-04', 4)],
      previous: [day('2026-02-01', 1), day('2026-02-02', 2)],
    });
  });

  it('leaves the comparison empty rather than borrowing from the window when the server sent less', () => {
    // A short answer must not silently make `previous` overlap `points` — the
    // comparison would then be against part of itself.
    const points = [day('2026-02-03', 3), day('2026-02-04', 4)];

    expect(splitWindows(points, 30)).toEqual({ points, previous: [] });
  });
});

describe('totalOf', () => {
  it('adds the window up', () => {
    expect(totalOf([day('a', 3), day('b', 0), day('c', 13)])).toBe(16);
  });

  it('is zero for an empty window', () => {
    expect(totalOf([])).toBe(0);
  });
});

describe('peakOf', () => {
  it('finds the busiest day', () => {
    expect(peakOf([day('a', 3), day('b', 24), day('c', 13)])).toEqual(day('b', 24));
  });

  it('keeps the earliest of a tie, so the marker does not jump as the window slides', () => {
    expect(peakOf([day('a', 5), day('b', 5)])).toEqual(day('a', 5));
  });

  it('still names a day when every day is zero — an all-zero window has a shape, not no data', () => {
    expect(peakOf([day('a', 0), day('b', 0)])).toEqual(day('a', 0));
  });

  it('is undefined only when there are no days at all', () => {
    expect(peakOf([])).toBeUndefined();
  });
});

describe('percentChange', () => {
  it('rounds to whole percent', () => {
    expect(percentChange(16, 8)).toBe(100);
    expect(percentChange(6, 8)).toBe(-25);
    expect(percentChange(8, 8)).toBe(0);
    // `Math.round` breaks a .5 tie toward +∞, so -12.5 is -12 and not -13.
    // Written down rather than corrected: the screen prints `|percent|` beside
    // an arrow, so a half-percent either way is not a number anyone reads.
    expect(percentChange(7, 8)).toBe(-12);
  });

  it('refuses to invent a denominator when nothing came before', () => {
    // 0 → 16 is not "+1600%", and it is not "+100%" either.
    expect(percentChange(16, 0)).toBeUndefined();
    expect(percentChange(0, 0)).toBeUndefined();
  });
});

describe('previousTotals', () => {
  it('is the doubled window minus the current one — the days just before it', () => {
    const current = { messagesSent: 10, reactionsGiven: 4, activeDays: 3 };
    const doubled = { messagesSent: 26, reactionsGiven: 9, activeDays: 7 };

    expect(previousTotals(current, doubled)).toEqual({
      messagesSent: 16,
      reactionsGiven: 5,
      activeDays: 4,
    });
  });

  it('is all zero when the doubled window found nothing more than the current one', () => {
    const current = { messagesSent: 5, reactionsGiven: 1, activeDays: 2 };

    expect(previousTotals(current, current)).toEqual({ messagesSent: 0, reactionsGiven: 0, activeDays: 0 });
  });
});
