import { and, asc, desc, eq, getTableColumns, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type {
  ModerationCursor,
  ModerationLog,
  ModerationLogEntry,
  ModerationLogPage,
} from '@chat/application/ports.js';
import { profiles } from './external-tables.js';
import { conversations, messages } from './schema.js';

/**
 * D-126 — the moderation log: `chat.messages` rows moderation retracted
 * (`retracted_at` set, `retracted_by` null, `retracted_reason` set; a user's own
 * retraction records `retracted_by`). Newest retraction first, then `id`, as a
 * keyset so a page boundary never skips or repeats a row.
 *
 * `retracted_at` is compared as the database's own string (microsecond
 * precision) — round-tripping it through a JS `Date` would truncate to
 * milliseconds and break the tie rule. Names are read at read time: the
 * sender's from `identity.profiles` (a soft-deleted profile still resolves,
 * like everywhere in chat), the conversation's from `chat.conversations`.
 * A soft-deleted *message* is not listed; a soft-deleted conversation still is
 * — the log is history, and its name must keep resolving.
 */
export const createModerationLog = (db: Database): ModerationLog => ({
  async list(limit: number, after: ModerationCursor | null): Promise<Result<ModerationLogPage, AppError>> {
    try {
      const cols = getTableColumns(messages);
      const rows = await db
        .select({
          id: cols.id,
          conversationId: cols.conversationId,
          conversationName: conversations.name,
          senderId: cols.senderId,
          senderName: profiles.displayName,
          body: cols.body,
          reason: cols.retractedReason,
          sentAt: cols.createdAt,
          retractedAt: cols.retractedAt,
        })
        .from(messages)
        .leftJoin(conversations, eq(conversations.id, messages.conversationId))
        .leftJoin(profiles, eq(profiles.id, messages.senderId))
        .where(
          and(
            isNull(messages.deletedAt),
            isNotNull(messages.retractedAt),
            isNull(messages.retractedBy),
            isNotNull(messages.retractedReason),
            after === null
              ? undefined
              : or(
                  sql`${messages.retractedAt} < ${after.retractedAt}::timestamptz`,
                  and(
                    sql`${messages.retractedAt} = ${after.retractedAt}::timestamptz`,
                    sql`${messages.id} > ${after.messageId}::uuid`,
                  ),
                ),
          ),
        )
        .orderBy(desc(messages.retractedAt), asc(messages.id))
        .limit(limit + 1);

      const page = rows.slice(0, limit);
      const items: ModerationLogEntry[] = page.map((row) => ({
        messageId: row.id,
        conversationId: row.conversationId,
        conversationName: row.conversationName ?? null,
        senderId: row.senderId,
        senderName: row.senderName ?? row.senderId,
        body: row.body,
        reason: row.reason ?? '',
        sentAt: row.sentAt,
        retractedAt: row.retractedAt ?? '',
      }));
      const last = items[items.length - 1];
      const next =
        rows.length > limit && last !== undefined
          ? { retractedAt: last.retractedAt, messageId: last.messageId }
          : null;
      return ok({ items, next });
    } catch (error) {
      return err(toAppError('listModeration', error));
    }
  },
});
