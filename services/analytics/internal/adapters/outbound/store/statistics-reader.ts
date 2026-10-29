import { sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { DailyCount, StatisticsRange } from '@analytics/domain/daily-series.js';
import type { StatisticsReader } from '@analytics/application/ports.js';
import { users } from './schema.js';

/**
 * `registrationsPerDay` (FR-6.6) — the one figure that is not computed from
 * an event, read from analytics' own copy of the users (`analytics.users`, D-129).
 *
 * This file used to declare itself as the whole `StatisticsReader` and stub
 * the other five with an explicit error. That was well-intentioned — a
 * caller saw a 500 naming the gap rather than a chart confidently showing
 * zero — but it meant three adapters each claimed the full port, so wiring
 * any one of them in left five endpoints answering "not implemented". Which
 * is what the first deploy of release #8 did.
 *
 * `Pick<StatisticsReader, 'registrationsPerDay'>` says what this actually is.
 * `adapters/outbound/store/statistics.ts` assembles the three, and the
 * compiler checks the result is complete.
 */
export const createRegistrationsReader = (db: Database): Pick<StatisticsReader, 'registrationsPerDay'> => ({
  async registrationsPerDay(range: StatisticsRange): Promise<Result<readonly DailyCount[], AppError>> {
    try {
      const day = sql<string>`to_char(${users.createdAt} at time zone 'utc', 'YYYY-MM-DD')`;
      const rows = await db
        .select({ day, count: sql<number>`count(*)::int` })
        .from(users)
        .where(
          sql`${users.createdAt} >= ${range.from}::date at time zone 'utc'
              and ${users.createdAt} < (${range.to}::date + interval '1 day') at time zone 'utc'`,
        )
        .groupBy(day);

      return ok(rows.map((row): DailyCount => ({ day: row.day, count: Number(row.count) })));
    } catch (error) {
      return err(toAppError('registrationsPerDay', error));
    }
  },
});
