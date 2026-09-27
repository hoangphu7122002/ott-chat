import type { AppError, Result } from '@ott/kernel';
import type { RegistrationsPerDayDto } from '@analytics/contract/api/statistics.js';
import { fillGaps, type StatisticsRange } from '@analytics/domain/daily-series.js';
import type { StatisticsReader } from './ports.js';

export interface RegistrationsPerDayPorts {
  readonly statistics: StatisticsReader;
}

/**
 * FR-6.6 — the whole use case: ask the port for the days it has a row for,
 * then fill every day `range` asked for and has none (T0's decision, "a gap
 * is not a zero", `domain/daily-series.ts#fillGaps`). `messagesPerDay` and
 * `dailyActiveUsers` (#58) call the same function; this ticket does not
 * re-decide it.
 */
export const registrationsPerDay = async (
  ports: RegistrationsPerDayPorts,
  range: StatisticsRange,
): Promise<Result<RegistrationsPerDayDto, AppError>> => {
  const result = await ports.statistics.registrationsPerDay(range);
  if (!result.ok) return result;

  return { ok: true, value: { points: fillGaps(range, result.value) } };
};
