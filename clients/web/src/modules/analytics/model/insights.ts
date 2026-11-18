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
