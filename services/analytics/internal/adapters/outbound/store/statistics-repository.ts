import { and, gte, lte, sql } from 'drizzle-orm';
import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { DailyCount, StatisticsRange } from '@analytics/domain/daily-series.js';
import type {
  ContentKindCount,
  ReactionCount,
  StatisticsReader,
  TopGroup,
} from '@analytics/application/ports.js';
import { dailyReactions, dailyUserActivity } from './schema.js';

/** `day BETWEEN range.from AND range.to`, inclusive both ends (`StatisticsRange`'s own contract). */
const inRange = (day: typeof dailyUserActivity.day | typeof dailyReactions.day, range: StatisticsRange) =>
  and(gte(day, range.from), lte(day, range.to));

/**
 * The read side of release #8's four figures that need no new data (T1,
 * FR-6.1, 6.2, 6.3, 6.5). Every method is a `GROUP BY day` (or, for
 * `byKind`, one row over the whole range) against `daily_user_activity` /
 * `daily_reactions` — no joins, no scan of `chat.messages`
 * (`docs/plan/release-8-statistics.md` §0). Constructor-injected `db`, same
 * as `analytics-writer.ts`.
 *
 * `topGroups` and `registrationsPerDay` are not this ticket's methods — FR-6.4
 * needs a table `daily_conversation_activity` does not exist yet (ticket
 * #59), and FR-6.6 is a cross-schema read of `identity.profiles` (ticket
 * #60). They are stubbed here, honestly, only so this object satisfies the
 * full `StatisticsReader` type `ports.ts` declares — neither is reachable
 * today: `handlers/top-groups.ts` and `handlers/registrations.ts` still
 * answer `notImplemented` unconditionally, without ever touching
 * `deps.statistics` (`types.ts`).
 */
export const createStatisticsRepository = (db: Database): StatisticsReader => ({
  /** FR-6.1. System-wide — `SUM(messages_sent)`, never `GROUP BY user_id` (D-118). */
  async messagesPerDay(range: StatisticsRange): Promise<Result<readonly DailyCount[], AppError>> {
    try {
      const rows = await db
        .select({
          day: dailyUserActivity.day,
          count: sql<number>`sum(${dailyUserActivity.messagesSent})::int`,
        })
        .from(dailyUserActivity)
        .where(inRange(dailyUserActivity.day, range))
        .groupBy(dailyUserActivity.day);
      return ok(rows);
    } catch (error) {
      return err(toAppError('messagesPerDay', error));
    }
  },

  /** FR-6.2. One row per (day, user) already — `COUNT(*)` per day *is* that day's distinct active users. */
  async dailyActiveUsers(range: StatisticsRange): Promise<Result<readonly DailyCount[], AppError>> {
    try {
      const rows = await db
        .select({ day: dailyUserActivity.day, count: sql<number>`count(*)::int` })
        .from(dailyUserActivity)
        .where(inRange(dailyUserActivity.day, range))
        .groupBy(dailyUserActivity.day);
      return ok(rows);
    } catch (error) {
      return err(toAppError('dailyActiveUsers', error));
    }
  },

  /**
   * FR-6.3. Totals over the whole range — one row, no `GROUP BY`. `coalesce`
   * matters here specifically because there is no `GROUP BY`: an aggregate
   * with zero matching rows still returns exactly one row, of `NULL`s, not
   * zero rows — the two day-series methods above never hit this because an
   * empty `GROUP BY day` legitimately returns no rows at all.
   */
  async byKind(range: StatisticsRange): Promise<Result<readonly ContentKindCount[], AppError>> {
    try {
      const rows = await db
        .select({
          text: sql<number>`coalesce(sum(${dailyUserActivity.textCount}), 0)::int`,
          image: sql<number>`coalesce(sum(${dailyUserActivity.imageCount}), 0)::int`,
          video: sql<number>`coalesce(sum(${dailyUserActivity.videoCount}), 0)::int`,
          document: sql<number>`coalesce(sum(${dailyUserActivity.documentCount}), 0)::int`,
          reaction: sql<number>`coalesce(sum(${dailyUserActivity.reactionsGiven}), 0)::int`,
        })
        .from(dailyUserActivity)
        .where(inRange(dailyUserActivity.day, range));
      const totals = rows[0];
      if (totals === undefined) return ok([]);
      return ok([
        { kind: 'text', count: totals.text },
        { kind: 'image', count: totals.image },
        { kind: 'video', count: totals.video },
        { kind: 'document', count: totals.document },
        { kind: 'reaction', count: totals.reaction },
      ]);
    } catch (error) {
      return err(toAppError('byKind', error));
    }
  },

  /** FR-6.5. Totals by reaction code over the whole range — `daily_reactions`, `GROUP BY reaction`. */
  async reactionCounts(range: StatisticsRange): Promise<Result<readonly ReactionCount[], AppError>> {
    try {
      const rows = await db
        .select({ code: dailyReactions.reaction, count: sql<number>`sum(${dailyReactions.count})::int` })
        .from(dailyReactions)
        .where(inRange(dailyReactions.day, range))
        .groupBy(dailyReactions.reaction);
      return ok(rows);
    } catch (error) {
      return err(toAppError('reactionCounts', error));
    }
  },

  /** FR-6.4 — ticket #59's method, not this ticket's. See the class doc above. */
  async topGroups(): Promise<Result<readonly TopGroup[], AppError>> {
    return err(
      appError(ErrorCode.Internal, 'not implemented yet — release #8, ticket #59 — most active groups'),
    );
  },

  /** FR-6.6 — ticket #60's method, not this ticket's. See the class doc above. */
  async registrationsPerDay(): Promise<Result<readonly DailyCount[], AppError>> {
    return err(
      appError(
        ErrorCode.Internal,
        'not implemented yet — release #8, ticket #60 — new registrations per day',
      ),
    );
  },
});
