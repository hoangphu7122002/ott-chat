import { sql } from 'drizzle-orm';
import { appError, err, ok, ErrorCode, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { DailyCount, StatisticsRange } from '@analytics/domain/daily-series.js';
import type {
  ContentKindCount,
  ReactionCount,
  StatisticsReader,
  TopGroup,
} from '@analytics/application/ports.js';
import { profiles } from './external-tables.js';

/**
 * `StatisticsReader` (`application/ports.ts`) is one port for all six
 * release #8 figures, wired into `AnalyticsDeps.statistics` as a single
 * optional object (`adapters/inbound/http/types.ts`) so the six handlers
 * never each grow their own dependency. That means the concrete adapter is
 * one file, filled in by whichever of #58/#59/#60 lands first and completed
 * by whichever lands after — the same incremental-fill-in this repository
 * already accepts for `handlers/*.ts` answering 501 until their ticket lands.
 *
 * Ticket #60 is `registrationsPerDay`, the only method implemented here. The
 * other five throw an explicit "not implemented" `AppError` rather than
 * silently returning an empty result — a caller sees a 500 naming the gap,
 * not a chart confidently showing zero.
 */
const notYetImplemented = (method: string, ticket: string): Result<never, AppError> =>
  err(appError(ErrorCode.Internal, `${method} not implemented yet — release #8, ${ticket}`));

export const createStatisticsReader = (db: Database): StatisticsReader => ({
  async messagesPerDay(): Promise<Result<readonly DailyCount[], AppError>> {
    return notYetImplemented('messagesPerDay', 'ticket #58 — messages per day');
  },

  async dailyActiveUsers(): Promise<Result<readonly DailyCount[], AppError>> {
    return notYetImplemented('dailyActiveUsers', 'ticket #58 — daily active users');
  },

  async byKind(): Promise<Result<readonly ContentKindCount[], AppError>> {
    return notYetImplemented('byKind', 'ticket #58 — distribution by content type');
  },

  async reactionCounts(): Promise<Result<readonly ReactionCount[], AppError>> {
    return notYetImplemented('reactionCounts', 'ticket #58 — reaction counts by type');
  },

  async topGroups(): Promise<Result<readonly TopGroup[], AppError>> {
    return notYetImplemented('topGroups', 'ticket #59 — most active groups');
  },

  /**
   * FR-6.6. Cross-schema read of `identity.profiles.created_at` (D-06,
   * `external-tables.ts`). Buckets explicitly `AT TIME ZONE 'utc'` rather
   * than trusting a bare `::date` cast, which truncates in the *session's*
   * timezone — that session default is UTC today, but a query that only
   * happens to agree with `domain/day.ts`'s bucketing is one `SET
   * timezone` away from silently disagreeing with the other five figures
   * (this ticket's own "watch out"). `to_char` on the UTC-shifted value
   * hands back the `YYYY-MM-DD` text `DailyCount.day` expects, sidestepping
   * whatever type the driver would otherwise parse a bare `date` column as.
   *
   * No `deleted_at` filter (see `external-tables.ts`) — every profile that
   * registered inside `range` is counted, soft-deleted or not.
   *
   * Returns only the days a row exists for, same contract as every other
   * day-series method here — filling the gap is `daily-series.ts#fillGaps`'s
   * job, called once by the use case, not repeated per adapter.
   */
  async registrationsPerDay(range: StatisticsRange): Promise<Result<readonly DailyCount[], AppError>> {
    try {
      const day = sql<string>`to_char(${profiles.createdAt} at time zone 'utc', 'YYYY-MM-DD')`;
      const rows = await db
        .select({ day, count: sql<number>`count(*)::int` })
        .from(profiles)
        .where(
          sql`${profiles.createdAt} >= ${range.from}::date at time zone 'utc'
              and ${profiles.createdAt} < (${range.to}::date + interval '1 day') at time zone 'utc'`,
        )
        .groupBy(day);

      return ok(rows.map((row): DailyCount => ({ day: row.day, count: Number(row.count) })));
    } catch (error) {
      return err(toAppError('registrationsPerDay', error));
    }
  },
});
