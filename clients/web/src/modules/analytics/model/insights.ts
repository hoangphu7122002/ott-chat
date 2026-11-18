import type { DailyPoint } from './days';

/**
 * Figures derived from the one day series `/statistics/me` already returns —
 * no new endpoint, no new column. All arithmetic, so it lives here rather
 * than in the page, and is unit-tested.
 */

/** A day counts as active when anything was sent on it. */
const isActive = (point: DailyPoint | undefined) => point !== undefined && point.count > 0;

/**
 * Consecutive active days ending at the window's last day. Today is not over
 * yet, so a quiet **last** day does not break a streak that was alive
 * yesterday: counting starts from the day before.
 */
export function currentStreak(points: readonly DailyPoint[]): number {
  let index = points.length - 1;
  if (index >= 0 && !isActive(points[index])) index -= 1;
  let streak = 0;
  while (index >= 0 && isActive(points[index])) {
    streak += 1;
    index -= 1;
  }
  return streak;
}

/** The longest run of consecutive active days inside the window. */
export function bestStreak(points: readonly DailyPoint[]): number {
  let best = 0;
  let run = 0;
  for (const point of points) {
    run = isActive(point) ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

/** Messages per active day, one decimal; `undefined` when there was no active day (no denominator). */
export function averagePerActiveDay(total: number, activeDays: number): number | undefined {
  if (activeDays <= 0) return undefined;
  return Math.round((total / activeDays) * 10) / 10;
}

/** Messages by UTC weekday, Monday first (index 0) to Sunday (index 6). */
export function weekdayTotals(points: readonly DailyPoint[]): number[] {
  const totals = [0, 0, 0, 0, 0, 0, 0];
  for (const point of points) {
    const utcDay = new Date(`${point.day}T00:00:00.000Z`).getUTCDay(); // 0 = Sunday
    const index = (utcDay + 6) % 7;
    totals[index] = (totals[index] ?? 0) + point.count;
  }
  return totals;
}

/** Index (Monday = 0) of the busiest weekday; earliest wins ties; `undefined` when all are zero. */
export function busiestWeekday(totals: readonly number[]): number | undefined {
  let best: number | undefined;
  totals.forEach((count, index) => {
    if (count > 0 && (best === undefined || count > (totals[best] ?? 0))) best = index;
  });
  return best;
}

export interface KindShare<K extends string = string> {
  readonly kind: K;
  readonly count: number;
  /** Whole percent of all counted items; shares may be off from 100 by rounding. */
  readonly percent: number;
}

/** Content-type mix as shares, biggest first, zero categories dropped. */
export function kindShares<K extends string>(
  kinds: readonly { readonly kind: K; readonly count: number }[],
): KindShare<K>[] {
  const total = kinds.reduce((sum, item) => sum + item.count, 0);
  if (total === 0) return [];
  return kinds
    .filter((item) => item.count > 0)
    .map((item) => ({ kind: item.kind, count: item.count, percent: Math.round((item.count / total) * 100) }))
    .sort((a, b) => b.count - a.count);
}

/**
 * The 24 UTC hour-of-day buckets `/statistics/me` returns, re-indexed to the
 * reader's local hour (D-150). The server cannot do it: the hour is bucketed in
 * UTC at ingest and a reader's zone is not known there.
 *
 * `offsetMinutes` is the zone's offset from UTC (positive east, i.e.
 * `-new Date().getTimezoneOffset()`), **rounded to a whole hour** because the
 * buckets are hours: a zone on the half hour (India, +5:30) lands up to thirty
 * minutes off, and the screen says the hours are approximate. One offset is
 * applied to the whole range, so a window that crosses a daylight-saving change
 * is off by an hour for the days on the other side of it.
 */
export function shiftHours(hoursUtc: readonly number[], offsetMinutes: number): number[] {
  const shift = Math.round(offsetMinutes / 60);
  const local = Array.from({ length: 24 }, () => 0);
  hoursUtc.forEach((count, utcHour) => {
    const localHour = (((utcHour + shift) % 24) + 24) % 24;
    local[localHour] = (local[localHour] ?? 0) + count;
  });
  return local;
}

/** Index (0-23) of the busiest hour; earliest wins ties; `undefined` when every hour is zero. */
export function busiestHour(hours: readonly number[]): number | undefined {
  let best: number | undefined;
  hours.forEach((count, hour) => {
    if (count > 0 && (best === undefined || count > (hours[best] ?? 0))) best = hour;
  });
  return best;
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export interface ByteSize {
  /** One decimal at most, never more digits than a reader needs. */
  readonly value: number;
  readonly unit: (typeof BYTE_UNITS)[number];
}

/** A byte count as a value and a unit (powers of 1024, what a file manager shows). */
export function byteSize(bytes: number): ByteSize {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return { value: Math.round(value * 10) / 10, unit: BYTE_UNITS[unit] ?? 'B' };
}

/** Whole percent of sent messages in all sent + received; `undefined` when there is neither (no denominator). */
export function sentShare(sent: number, received: number): number | undefined {
  const total = sent + received;
  return total <= 0 ? undefined : Math.round((sent / total) * 100);
}
