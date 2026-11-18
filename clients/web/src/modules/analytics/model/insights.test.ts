import { describe, expect, it } from 'vitest';
import {
  averagePerActiveDay,
  bestStreak,
  busiestWeekday,
  currentStreak,
  kindShares,
  weekdayTotals,
} from './insights';

const pts = (counts: number[]) =>
  counts.map((count, i) => ({ day: `2026-02-${String(i + 1).padStart(2, '0')}`, count }));

describe('currentStreak', () => {
  it('counts back from the last day', () => expect(currentStreak(pts([0, 1, 2, 3]))).toBe(3));
  it('survives a quiet today when yesterday was active', () => expect(currentStreak(pts([1, 1, 0]))).toBe(2));
  it('is 0 after two quiet days', () => expect(currentStreak(pts([1, 1, 0, 0]))).toBe(0));
  it('is 0 for an empty window', () => expect(currentStreak([])).toBe(0));
});

describe('bestStreak', () => {
  it('finds the longest run', () => expect(bestStreak(pts([1, 1, 0, 1, 1, 1, 0]))).toBe(3));
  it('is 0 with no activity', () => expect(bestStreak(pts([0, 0]))).toBe(0));
});

describe('averagePerActiveDay', () => {
  it('rounds to one decimal', () => expect(averagePerActiveDay(10, 3)).toBe(3.3));
  it('has no answer without an active day', () => expect(averagePerActiveDay(0, 0)).toBeUndefined());
});

describe('weekdayTotals / busiestWeekday', () => {
  it('buckets by UTC weekday, Monday first', () => {
    // 2026-02-02 is a Monday, 2026-02-08 a Sunday.
    const totals = weekdayTotals([
      { day: '2026-02-02', count: 4 },
      { day: '2026-02-09', count: 1 },
      { day: '2026-02-08', count: 2 },
    ]);
    expect(totals).toEqual([5, 0, 0, 0, 0, 0, 2]);
    expect(busiestWeekday(totals)).toBe(0);
  });
  it('has no busiest day when all zero; earliest wins ties', () => {
    expect(busiestWeekday([0, 0, 0, 0, 0, 0, 0])).toBeUndefined();
    expect(busiestWeekday([0, 3, 0, 3, 0, 0, 0])).toBe(1);
  });
});

describe('kindShares', () => {
  it('drops zeros, sorts, and gives percents', () => {
    expect(
      kindShares([
        { kind: 'image', count: 0 },
        { kind: 'text', count: 3 },
        { kind: 'reaction', count: 1 },
      ]),
    ).toEqual([
      { kind: 'text', count: 3, percent: 75 },
      { kind: 'reaction', count: 1, percent: 25 },
    ]);
  });
  it('is empty when nothing counted', () => expect(kindShares([{ kind: 'text', count: 0 }])).toEqual([]));
});
