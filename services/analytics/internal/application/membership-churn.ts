import { ok, type AppError, type Result } from '@ott/kernel';
import { daysInRange, type StatisticsRange } from '@analytics/domain/daily-series.js';
import type { MembershipChurnDay, StatisticsReader } from './ports.js';

/**
 * D-150 (admin) — group members who joined and left per day, system-wide.
 * Gap-filled here like every other day series (`daily-series.ts`): a day with
 * no joins or leaves has no row, and a chart must not close the gap.
 */
export const membershipChurn = async (
  ports: { statistics: StatisticsReader },
  range: StatisticsRange,
): Promise<Result<readonly MembershipChurnDay[], AppError>> => {
  const result = await ports.statistics.membershipChurn(range);
  if (!result.ok) return result;
  const byDay = new Map(result.value.map((row) => [row.day, row]));
  return ok(daysInRange(range).map((day) => byDay.get(day) ?? { day, joined: 0, left: 0 }));
};
