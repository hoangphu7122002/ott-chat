/**
 * A day-granular series, and the seam ticket's first decision made real
 * (docs/plan/release-8-statistics.md §3, "a gap is not a zero"):
 *
 * `daily_user_activity` and the identity `profiles` table both write **no row**
 * for a day with no activity — that is the aggregate-at-write-time design
 * (release #5), not a defect. A naive `SELECT … GROUP BY day` therefore returns
 * fewer points than the range asked for, and a chart that does not know the
 * difference silently closes the gap: "nobody sent anything on Tuesday" reads
 * identically to "Tuesday did not happen".
 *
 * **Decided here: the server fills the series**, once, in this function —
 * never the client, and never repeated per use case. `messages-per-day`,
 * `dau` and `registrations-per-day` (T1/T3) all call `fillGaps` on whatever
 * their repository returns; none of them re-decides this.
 */

/** A day string is always UTC (`domain/day.ts`) — see `fillGaps` for what that means for a reader elsewhere. */
export interface DailyCount {
  readonly day: string;
  readonly count: number;
}

/** An inclusive range of UTC calendar days, both ends `YYYY-MM-DD` (`domain/day.ts`'s format). */
export interface StatisticsRange {
  readonly from: string;
  readonly to: string;
}

/**
 * Every UTC calendar day from `range.from` to `range.to`, inclusive, in order.
 *
 * Parsed with a `T00:00:00.000Z` suffix rather than handed bare to `Date` —
 * `new Date('2026-09-25')` is already UTC midnight in every engine this runs
 * on, but writing the suffix out makes that not an accident a reader has to
 * verify.
 */
export function daysInRange(range: StatisticsRange): readonly string[] {
  const days: string[] = [];
  const cursor = new Date(`${range.from}T00:00:00.000Z`);
  const end = new Date(`${range.to}T00:00:00.000Z`);

  while (cursor.getTime() <= end.getTime()) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return days;
}

/**
 * Fills every day in `range` that `points` did not cover, with `count: 0`.
 * Output is always exactly `daysInRange(range).length` long, in order —
 * a caller never has to re-check "did I get everything I asked for".
 *
 * `points` is trusted to carry at most one row per day (the repository's
 * `GROUP BY day` already guarantees that); a duplicate would silently
 * overwrite here, which is the repository's bug to fix, not this
 * function's to defend against.
 *
 * **The label on the resulting axis is UTC, not the reader's timezone**
 * (`docs/plan/release-8-statistics.md` §3, decision 2). `domain/day.ts`
 * mints `day` from `occurredAt.toISOString()`, always UTC. A reader in
 * Asia/Ho_Chi_Minh (UTC+7) has a local midnight that falls at 17:00 UTC —
 * seven hours off the UTC boundary this series buckets by — so a message
 * sent near the reader's own midnight can land in the UTC day next to the
 * one the reader would call "today". That cannot be fixed here: a
 * day-granular aggregate cannot be re-bucketed after the fact, because the
 * hour within the day is already gone. The chosen fix is cheaper and
 * honest — every chart built on this series labels its axis "UTC", not
 * "your day" (T4).
 */
export function fillGaps(range: StatisticsRange, points: readonly DailyCount[]): readonly DailyCount[] {
  const countByDay = new Map(points.map((point) => [point.day, point.count]));
  return daysInRange(range).map((day) => ({ day, count: countByDay.get(day) ?? 0 }));
}

/**
 * The last `days` UTC calendar days ending on `now`'s UTC day, inclusive —
 * FR-6.1's acceptance criterion, "a chart over the last 30 days". `now`
 * always comes from a `Clock` port, never `Date.now()` directly, so a test
 * can fix "today" instead of racing the real clock.
 */
export function defaultRange(now: Date, days = 30): StatisticsRange {
  const to = now.toISOString().slice(0, 10);
  const from = new Date(`${to}T00:00:00.000Z`);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  return { from: from.toISOString().slice(0, 10), to };
}
