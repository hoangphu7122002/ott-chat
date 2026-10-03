import { describe, expect, it } from 'vitest';
import { fillGaps, formatUtcDay, utcDayRange } from './days';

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

describe('formatUtcDay', () => {
  it('writes the day the way the language writes it, not as ISO', () => {
    // The exact wording is ICU's, not ours, so this asserts the two things
    // that are actually ours: the day number survives, and the two languages
    // do not produce the same string.
    const en = formatUtcDay('2026-09-28', 'en-GB');
    const vi = formatUtcDay('2026-09-28', 'vi-VN');

    expect(en).toContain('28');
    expect(vi).toContain('28');
    expect(en).not.toBe('2026-09-28');
    expect(en).not.toBe(vi);
  });

  it('reads the day in UTC, never in whatever zone the reader is in', () => {
    // Without `timeZone: 'UTC'` this parses midnight UTC and then prints it
    // locally, so anywhere west of Greenwich the caption would name the
    // PREVIOUS day — the exact class of error the ISO caption was avoiding by
    // being ugly. `Asia/Ho_Chi_Minh` (UTC+7) is the seed's zone and rounds the
    // other way, so both directions are covered by the two ends of a window.
    expect(formatUtcDay('2026-01-01', 'en-GB')).toContain('1');
    expect(formatUtcDay('2026-01-01', 'en-GB')).toContain('Jan');
    expect(formatUtcDay('2026-12-31', 'en-GB')).toContain('31');
    expect(formatUtcDay('2026-12-31', 'en-GB')).toContain('Dec');
  });

  it('adds the year only when asked', () => {
    expect(formatUtcDay('2026-09-28', 'en-GB', true)).toContain('2026');
    expect(formatUtcDay('2026-09-28', 'en-GB')).not.toContain('2026');
  });
});
