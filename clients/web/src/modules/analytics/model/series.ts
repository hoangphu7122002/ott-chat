import type { DailyPoint } from './days';

/**
 * What one day-series figure answers once the window is known (T28).
 *
 * The screen asks three questions of every line chart — *how much in total*,
 * *when was the busiest day and how busy*, and *is that more or less than
 * before* — and none of them is a property of a `<path>`. They are arithmetic,
 * so they live here beside `fillGaps` rather than inside a component, and they
 * are the same three for all three series.
 */
export interface DailySeries {
  /** The window on screen, oldest first, gap-filled — exactly `days` points. */
  readonly points: readonly DailyPoint[];
  /** The `days` immediately before it, for the comparison. Same length. */
  readonly previous: readonly DailyPoint[];
}

/**
 * Splits a `2 × days` request into the window on screen and the one before it.
 *
 * **Why one request rather than two.** The routes take `from`/`to` and nothing
 * else (`StatisticsRangeQuery`; the client once sent `?days=`, which four
 * routes ignored and one refused). A previous-period comparison is therefore
 * either a second round trip per figure — three more requests on a screen that
 * already makes six — or one request for twice the window, split here. The
 * server gap-fills, so the doubled range is exactly `2 × days` points and the
 * split is an index.
 */
export function splitWindows(points: readonly DailyPoint[], days: number): DailySeries {
  return { points: points.slice(-days), previous: points.slice(0, Math.max(points.length - days, 0)) };
}

/** Everything that happened in the window. Meaningful for messages and sign-ups; see `peakOf` for DAU. */
export function totalOf(points: readonly DailyPoint[]): number {
  return points.reduce((sum, point) => sum + point.count, 0);
}

/**
 * The busiest day, and how busy — the honest headline for *daily active
 * users*, which is the one series that must never be summed: a person active
 * on twenty days is one person, and adding the days up counts them twenty
 * times.
 *
 * Ties go to the **earliest** day, so the marker does not jump between two
 * equal days when the window slides.
 */
export function peakOf(points: readonly DailyPoint[]): DailyPoint | undefined {
  return points.reduce<DailyPoint | undefined>(
    (best, point) => (best === undefined || point.count > best.count ? point : best),
    undefined,
  );
}

/**
 * How a figure moved against the window before it.
 *
 * `undefined` rather than `Infinity` or `100%` when nothing came before: going
 * from zero to sixteen is not a percentage, and printing one would be
 * inventing a denominator. The screen says so in words instead.
 */
export function percentChange(current: number, previous: number): number | undefined {
  if (previous === 0) return undefined;
  return Math.round(((current - previous) / previous) * 100);
}

/** The three headline totals `MyActivityDto.totals` carries (D-124, `stats.me.*`). */
export interface MyActivityTotals {
  readonly messagesSent: number;
  readonly reactionsGiven: number;
  readonly activeDays: number;
}

/**
 * The `days`-long window immediately before the current one, for `/statistics/me`'s
 * `StatTile`s — derived from one extra request rather than a second range.
 *
 * `MyActivityDto` answers one window's totals, not a series, so `splitWindows`
 * (an index into an already-doubled array) does not apply here. But
 * `daily_user_activity` is additive over disjoint UTC days, and "the last
 * `2 × days` days" and "the last `days` days" are nested, contiguous windows —
 * so `doubled − current` is exactly the `days` immediately before it, the same
 * one-extra-request-instead-of-two philosophy `splitWindows` documents,
 * applied to a total instead of a day series.
 */
export function previousTotals(current: MyActivityTotals, doubled: MyActivityTotals): MyActivityTotals {
  return {
    messagesSent: doubled.messagesSent - current.messagesSent,
    reactionsGiven: doubled.reactionsGiven - current.reactionsGiven,
    activeDays: doubled.activeDays - current.activeDays,
  };
}
