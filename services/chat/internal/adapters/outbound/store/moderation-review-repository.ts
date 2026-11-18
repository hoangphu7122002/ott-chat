import { and, desc, eq, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ModerationReview, ModerationReviewRepository } from '@chat/application/ports.js';
import { parseReviewVerdict, type ReviewEffect } from '@chat/domain/moderation-review.js';
import { createMessageRepository } from './message-repository.js';
import { moderationReviews } from './schema.js';

/**
 * D-152 — `ModerationReviewRepository` on `chat.moderation_reviews`.
 *
 * `record` runs the message effect and the audit insert in **one transaction**,
 * through the ordinary message repository bound to that transaction (as
 * `transaction-runner.ts` does), so there is no second copy of `retract`'s or
 * `restore`'s query. When the effect fails the transaction rolls back and no
 * decision is recorded.
 */
export const createModerationReviewRepository = (db: Database): ModerationReviewRepository => ({
  async latest(messageId: string): Promise<Result<ModerationReview | null, AppError>> {
    try {
      const rows = await db
        .select()
        .from(moderationReviews)
        .where(and(eq(moderationReviews.messageId, messageId), isNull(moderationReviews.deletedAt)))
        .orderBy(desc(moderationReviews.createdAt), desc(moderationReviews.id))
        .limit(1);
      const row = rows[0];
      if (row === undefined) return ok(null);
      const verdict = parseReviewVerdict(row.decision, row.reason ?? undefined);
      if (!verdict.ok) return err(toAppError('latestModerationReview', new Error(verdict.error.message)));
      return ok({
        id: row.id,
        messageId: row.messageId,
        reviewerId: row.reviewerId,
        verdict: verdict.value,
        restored: row.restored,
        retractedAt: row.retractedAt,
        retractedReason: row.retractedReason,
        decidedAt: new Date(row.createdAt),
      });
    } catch (error) {
      return err(toAppError('latestModerationReview', error));
    }
  },

  async record(review: ModerationReview, effect: ReviewEffect, now: Date): Promise<Result<void, AppError>> {
    let failure: AppError | undefined;
    try {
      await db.transaction(async (tx) => {
        const messages = createMessageRepository(tx);
        if (effect !== 'none') {
          const changed =
            effect === 'restore'
              ? await messages.restore(review.messageId)
              : await messages.retract(review.messageId, null, review.retractedReason, now);
          if (!changed.ok) {
            failure = changed.error;
            tx.rollback();
          }
        }
        await tx.insert(moderationReviews).values({
          id: review.id,
          messageId: review.messageId,
          reviewerId: review.reviewerId,
          decision: review.verdict.decision,
          reason: review.verdict.decision === 'rejected' ? review.verdict.reason : null,
          restored: review.restored,
          retractedAt: review.retractedAt,
          retractedReason: review.retractedReason,
          createdAt: review.decidedAt.toISOString(),
        });
      });
      return ok(undefined);
    } catch (error) {
      if (failure !== undefined) return err(failure);
      return err(toAppError('recordModerationReview', error));
    }
  },
});
