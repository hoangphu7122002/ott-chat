import { describe, expect, it } from 'vitest';
import {
  averagePerActiveDay,
  bestStreak,
  busiestHour,
  busiestWeekday,
  byteSize,
  currentStreak,
  kindShares,
  sentShare,
  shiftHours,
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

describe('shiftHours', () => {
  const utc = Array.from({ length: 24 }, (_, hour) => (hour === 20 ? 5 : 0));

  it('moves a bucket east for a positive offset, wrapping past midnight', () => {
    // 20:00 UTC in Ho Chi Minh (UTC+7) is 03:00 the next day.
    expect(shiftHours(utc, 7 * 60)[3]).toBe(5);
  });

  it('moves a bucket west for a negative offset, wrapping before midnight', () => {
    const early = Array.from({ length: 24 }, (_, hour) => (hour === 2 ? 4 : 0));
    // 02:00 UTC in New York (UTC-5) is 21:00 the previous day.
    expect(shiftHours(early, -5 * 60)[21]).toBe(4);
  });

  it('leaves UTC alone and keeps the total', () => {
    expect(shiftHours(utc, 0)).toEqual(utc);
    expect(shiftHours(utc, 330).reduce((a, b) => a + b, 0)).toBe(5);
  });

  it('rounds a half-hour zone to the hour (India, +5:30 -> +6)', () => {
    expect(shiftHours(utc, 330)[2]).toBe(5);
  });
});

describe('busiestHour', () => {
  it('is the hour with the most, earliest on a tie', () => {
    expect(busiestHour([0, 3, 0, 3, 1])).toBe(1);
  });
  it('is undefined when every hour is zero', () => expect(busiestHour(Array(24).fill(0))).toBeUndefined());
});

describe('byteSize', () => {
  it('stays in bytes below a kilobyte', () => expect(byteSize(900)).toEqual({ value: 900, unit: 'B' }));
  it('scales by 1024 with one decimal', () => {
    expect(byteSize(1536)).toEqual({ value: 1.5, unit: 'KB' });
    expect(byteSize(5 * 1024 * 1024)).toEqual({ value: 5, unit: 'MB' });
    expect(byteSize(4_000_000_000)).toEqual({ value: 3.7, unit: 'GB' });
  });
  it('treats a negative as zero', () => expect(byteSize(-1)).toEqual({ value: 0, unit: 'B' }));
});

describe('sentShare', () => {
  it('is the whole percent of everything that moved through your conversations', () => {
    expect(sentShare(1, 3)).toBe(25);
  });
  it('has no answer with nothing sent or received', () => expect(sentShare(0, 0)).toBeUndefined());
});
