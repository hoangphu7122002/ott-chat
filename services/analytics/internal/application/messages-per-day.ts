import { ok, type AppError, type Result } from '@ott/kernel';
import { fillGaps, type DailyCount, type StatisticsRange } from '@analytics/domain/daily-series.js';
import type { StatisticsReader } from './ports.js';

/**
 * FR-6.1 — system-wide messages sent per day. Thin: the reader already does
 * the `SUM … GROUP BY day`, so this only fills the gap `daily_user_activity`
 * leaves for a day with no activity (T0 decision 1, `daily-series.ts`) —
 * done here, once, never in the repository and never duplicated per figure.
 */
export const messagesPerDay = async (
  ports: { statistics: StatisticsReader },
  range: StatisticsRange,
): Promise<Result<readonly DailyCount[], AppError>> => {
  const result = await ports.statistics.messagesPerDay(range);
  if (!result.ok) return result;
  return ok(fillGaps(range, result.value));
};
