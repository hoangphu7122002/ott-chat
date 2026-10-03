import { and, asc, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { StatisticsRange } from '@analytics/domain/daily-series.js';
import type {
  StatisticsReader,
  UserActivity,
  UserActivityCursor,
  UserActivityPage,
} from '@analytics/application/ports.js';
import { dailyUserActivity } from './schema.js';
import { profiles } from './external-tables.js';

/**
 * `activityByUser` (D-125) — `daily_user_activity` summed per user over the
 * range, joined to `identity.profiles` (D-06) for the name and email.
 *
 * The inner join drops users whose profile is soft-deleted or missing; the
 * `having` drops users whose rows in the range are all zero. The keyset
 * condition lives in `having` too, because it compares the aggregate. It is
 * fetched `limit + 1` deep so "is there a next page" needs no second query.
 */
export const createUserActivityReader = (db: Database): Pick<StatisticsReader, 'activityByUser'> => ({
  async activityByUser(
    range: StatisticsRange,
    limit: number,
    cursor: UserActivityCursor | null,
  ): Promise<Result<UserActivityPage, AppError>> {
    try {
      const messagesSent = sql<number>`sum(${dailyUserActivity.messagesSent})::int`;
      const reactionsGiven = sql<number>`sum(${dailyUserActivity.reactionsGiven})::int`;
      const activeDays = sql<number>`(count(*) filter (where ${dailyUserActivity.messagesSent} > 0 or ${dailyUserActivity.reactionsGiven} > 0))::int`;

      const active = sql`sum(${dailyUserActivity.messagesSent}) + sum(${dailyUserActivity.reactionsGiven}) > 0`;
      const after =
        cursor === null
          ? undefined
          : sql`(sum(${dailyUserActivity.messagesSent}) < ${cursor.messagesSent}
                 or (sum(${dailyUserActivity.messagesSent}) = ${cursor.messagesSent}
                     and ${dailyUserActivity.userId} > ${cursor.userId}::uuid))`;

      const rows = await db
        .select({
          userId: dailyUserActivity.userId,
          displayName: profiles.displayName,
          email: profiles.email,
          messagesSent,
          reactionsGiven,
          activeDays,
        })
        .from(dailyUserActivity)
        .innerJoin(profiles, eq(profiles.id, dailyUserActivity.userId))
        .where(
          and(
            gte(dailyUserActivity.day, range.from),
            lte(dailyUserActivity.day, range.to),
            isNull(profiles.deletedAt),
          ),
        )
        .groupBy(dailyUserActivity.userId, profiles.displayName, profiles.email)
        .having(after === undefined ? active : and(active, after))
        .orderBy(desc(messagesSent), asc(dailyUserActivity.userId))
        .limit(limit + 1);

      const items = rows.slice(0, limit).map((row): UserActivity => ({
        userId: row.userId,
        displayName: row.displayName,
        email: row.email,
        messagesSent: Number(row.messagesSent),
        reactionsGiven: Number(row.reactionsGiven),
        activeDays: Number(row.activeDays),
      }));
      const last = items[items.length - 1];
      const next: UserActivityCursor | null =
        rows.length > limit && last !== undefined
          ? { messagesSent: last.messagesSent, userId: last.userId }
          : null;
      return ok({ items, next });
    } catch (error) {
      return err(toAppError('activityByUser', error));
    }
  },
});
