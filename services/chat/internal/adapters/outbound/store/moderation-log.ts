import { and, asc, desc, eq, getTableColumns, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type {
  ModerationCursor,
  ModerationLog,
  ModerationLogEntry,
  ModerationLogPage,
  ModerationReviewSummary,
} from '@chat/application/ports.js';
import { isRejectReason } from '@chat/domain/moderation-review.js';
import { conversations, messages, moderationReviews, users } from './schema.js';

const toSummary = (row: {
  reviewDecision: string | null;
  reviewReason: string | null;
  reviewerId: string | null;
  reviewRestored: boolean | null;
  reviewedAt: string | null;
}): ModerationReviewSummary | null => {
  // `pending` is a withdrawn review: the entry reads as not reviewed.
  if (row.reviewerId === null || row.reviewedAt === null || row.reviewRestored === null) return null;
  if (row.reviewDecision !== 'approved' && row.reviewDecision !== 'rejected') return null;
  return {
    decision: row.reviewDecision,
    reason: row.reviewReason !== null && isRejectReason(row.reviewReason) ? row.reviewReason : null,
    reviewerId: row.reviewerId,
    decidedAt: row.reviewedAt,
    restored: row.reviewRestored,
  };
};

/**
 * D-126 — the moderation log: `chat.messages` rows moderation retracted
 * (`retracted_at` set, `retracted_by` null, `retracted_reason` set; a user's own
 * retraction records `retracted_by`). Newest retraction first, then `id`, as a
 * keyset so a page boundary never skips or repeats a row.
 *
 * `retracted_at` is compared as the database's own string (microsecond
 * precision) — round-tripping it through a JS `Date` would truncate to
 * milliseconds and break the tie rule. Names are read at read time: the
 * sender's from `chat.users` (chat's copy of the profiles, D-129) (a soft-deleted profile still resolves,
 * like everywhere in chat), the conversation's from `chat.conversations`.
 * A soft-deleted *message* is not listed; a soft-deleted conversation still is
 * — the log is history, and its name must keep resolving.
 *
 * D-152 — each entry carries its newest review. A message a review **restored**
 * (`restored`, no `retracted_*` of its own any more) is still listed, with the
 * retraction as the review snapshotted it, so the reviewer sees what they
 * overturned and can reverse it. The keyset runs on that same `coalesce`.
 */
export const createModerationLog = (db: Database): ModerationLog => ({
  async list(limit: number, after: ModerationCursor | null): Promise<Result<ModerationLogPage, AppError>> {
    try {
      const cols = getTableColumns(messages);
      const latest = db
        .selectDistinctOn([moderationReviews.messageId], {
          messageId: moderationReviews.messageId,
          decision: moderationReviews.decision,
          reason: moderationReviews.reason,
          reviewerId: moderationReviews.reviewerId,
          restored: moderationReviews.restored,
          retractedAt: moderationReviews.retractedAt,
          retractedReason: moderationReviews.retractedReason,
          decidedAt: moderationReviews.createdAt,
        })
        .from(moderationReviews)
        .where(isNull(moderationReviews.deletedAt))
        .orderBy(moderationReviews.messageId, desc(moderationReviews.createdAt), desc(moderationReviews.id))
        .as('latest_review');
      const retractedAt = sql<string>`coalesce(${messages.retractedAt}, ${latest.retractedAt})`;
      const rows = await db
        .select({
          id: cols.id,
          conversationId: cols.conversationId,
          conversationName: conversations.name,
          senderId: cols.senderId,
          senderName: users.displayName,
          body: cols.body,
          reason: sql<string | null>`coalesce(${messages.retractedReason}, ${latest.retractedReason})`,
          sentAt: cols.createdAt,
          retractedAt,
          reviewDecision: latest.decision,
          reviewReason: latest.reason,
          reviewerId: latest.reviewerId,
          reviewRestored: latest.restored,
          reviewedAt: latest.decidedAt,
        })
        .from(messages)
        .leftJoin(conversations, eq(conversations.id, messages.conversationId))
        .leftJoin(users, eq(users.id, messages.senderId))
        .leftJoin(latest, eq(latest.messageId, messages.id))
        .where(
          and(
            isNull(messages.deletedAt),
            or(
              and(
                isNotNull(messages.retractedAt),
                isNull(messages.retractedBy),
                isNotNull(messages.retractedReason),
              ),
              and(isNull(messages.retractedAt), eq(latest.restored, true)),
            ),
            after === null
              ? undefined
              : or(
                  sql`${retractedAt} < ${after.retractedAt}::timestamptz`,
                  and(
                    sql`${retractedAt} = ${after.retractedAt}::timestamptz`,
                    sql`${messages.id} > ${after.messageId}::uuid`,
                  ),
                ),
          ),
        )
        .orderBy(desc(retractedAt), asc(messages.id))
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
        retractedAt: row.retractedAt,
        review: toSummary(row),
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
