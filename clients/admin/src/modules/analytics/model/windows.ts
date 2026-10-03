/**
 * The windows the range picker offers. Both admin routes take `from`/`to`
 * (`StatisticsRangeQuery`); a window is a number of days the client turns into
 * that pair (`rangeOf`), never a parameter the server has to learn.
 */
export const STATISTICS_WINDOWS = [7, 30, 90] as const;

export type StatisticsWindow = (typeof STATISTICS_WINDOWS)[number];

export const STATISTICS_WINDOW_DAYS: StatisticsWindow = 30;

/** A fixed top-N: "most active groups" has no honest meaning with a cursor. */
export const TOP_GROUPS_LIMIT = 5;

/** `from`/`to` (inclusive UTC `YYYY-MM-DD`) for the `days` days ending at `end`. */
export function rangeOf(days: number, end: Date = new Date()): { from: string; to: string } {
  const to = end.toISOString().slice(0, 10);
  const start = new Date(Date.parse(`${to}T00:00:00.000Z`) - (days - 1) * 24 * 60 * 60 * 1000);
  return { from: start.toISOString().slice(0, 10), to };
}
