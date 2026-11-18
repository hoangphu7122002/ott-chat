import { and, asc, gte, lte } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { StatisticsRange } from '@analytics/domain/daily-series.js';
import type { MembershipChurnDay, StatisticsReader } from '@analytics/application/ports.js';
import { dailyMembershipChurn } from './schema.js';

/**
 * `membershipChurn` (D-150) — one row per day with a join or a leave, from the
 * table the writer folds system messages into. System-wide by construction:
 * the table has no user column.
 */
export const createMembershipChurnReader = (db: Database): Pick<StatisticsReader, 'membershipChurn'> => ({
  async membershipChurn(range: StatisticsRange): Promise<Result<readonly MembershipChurnDay[], AppError>> {
    try {
      const rows = await db
        .select({
          day: dailyMembershipChurn.day,
          joined: dailyMembershipChurn.membersJoined,
          left: dailyMembershipChurn.membersLeft,
        })
        .from(dailyMembershipChurn)
        .where(and(gte(dailyMembershipChurn.day, range.from), lte(dailyMembershipChurn.day, range.to)))
        .orderBy(asc(dailyMembershipChurn.day));
      return ok(rows);
    } catch (error) {
      return err(toAppError('membershipChurn', error));
    }
  },
});
