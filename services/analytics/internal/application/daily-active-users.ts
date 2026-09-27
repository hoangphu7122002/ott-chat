import { ok, type AppError, type Result } from '@ott/kernel';
import { fillGaps, type DailyCount, type StatisticsRange } from '@analytics/domain/daily-series.js';
import type { StatisticsReader } from './ports.js';

/**
 * FR-6.2 — distinct users with at least one row that day. Thin, same shape
 * as `messagesPerDay`: the reader already does `COUNT(*) GROUP BY day`, this
 * only fills the gap a day with no activity leaves (T0 decision 1).
 */
export const dailyActiveUsers = async (
  ports: { statistics: StatisticsReader },
  range: StatisticsRange,
): Promise<Result<readonly DailyCount[], AppError>> => {
  const result = await ports.statistics.dailyActiveUsers(range);
  if (!result.ok) return result;
  return ok(fillGaps(range, result.value));
};
