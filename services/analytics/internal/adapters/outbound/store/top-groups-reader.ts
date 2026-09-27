import { and, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { StatisticsRange } from '@analytics/domain/daily-series.js';
import type { StatisticsReader, TopGroup } from '@analytics/application/ports.js';
import { dailyConversationActivity } from './schema.js';
import { chatConversations } from './external-tables.js';

/**
 * FR-6.4's read side: ranks `analytics.daily_conversation_activity` by
 * `SUM(messages_sent)` over `range`, joined to `chat.conversations` for the
 * name (a cross-schema *read*, D-06 — the same pattern T3 will use for
 * `identity.profiles`).
 *
 * Only `topGroups`, not the full `StatisticsReader` — T1 (#58) and T3 (#60)
 * each own the other five methods, and nothing wires a real adapter into
 * `AnalyticsDeps.statistics` yet (no HTTP entrypoint exists for this service
 * today). Whichever ticket stands that entrypoint up composes this reader
 * with theirs into one object satisfying the full interface; naming this
 * file for the one method it owns, rather than `statistics-reader.ts`, is
 * what keeps that composition an addition instead of an edit to a file every
 * one of the three tickets would otherwise share.
 *
 * Excludes a direct conversation (`kind <> 'group'`) — "most active groups"
 * has no honest meaning for one, and a direct conversation's `name` is
 * always `null` anyway — and a soft-deleted one (every query filters
 * `deleted_at`, NFR-10).
 */
export const createTopGroupsReader = (db: Database): Pick<StatisticsReader, 'topGroups'> => ({
  async topGroups(range: StatisticsRange, limit: number): Promise<Result<readonly TopGroup[], AppError>> {
    try {
      const messageCount = sql<number>`sum(${dailyConversationActivity.messagesSent})::int`;

      const rows = await db
        .select({
          conversationId: dailyConversationActivity.conversationId,
          name: chatConversations.name,
          messageCount,
        })
        .from(dailyConversationActivity)
        .innerJoin(chatConversations, eq(chatConversations.id, dailyConversationActivity.conversationId))
        .where(
          and(
            gte(dailyConversationActivity.day, range.from),
            lte(dailyConversationActivity.day, range.to),
            eq(chatConversations.kind, 'group'),
            isNull(chatConversations.deletedAt),
          ),
        )
        .groupBy(dailyConversationActivity.conversationId, chatConversations.name)
        .orderBy(desc(messageCount))
        .limit(limit);

      // A group always has a name (GLOSSARY.md "Group"); the `?? ''` is only
      // for the type checker, not a case this join is expected to hit given
      // the `kind = 'group'` filter above.
      return ok(rows.map((row) => ({ ...row, name: row.name ?? '' })));
    } catch (error) {
      return err(toAppError('topGroups', error));
    }
  },
});
