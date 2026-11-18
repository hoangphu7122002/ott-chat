import {
  appError,
  err,
  ErrorCode,
  notFound,
  ok,
  uuidv7,
  type AppError,
  type Clock,
  type Result,
} from '@ott/kernel';
import { isDeleted, isRetracted } from '@chat/domain/message.js';
import {
  isModerationRetraction,
  restoresMessage,
  sameVerdict,
  type ReviewEffect,
  type ReviewVerdict,
} from '@chat/domain/moderation-review.js';
import type { MessageRepository, ModerationReview, ModerationReviewRepository } from './ports.js';

export interface ReviewModerationInput {
  readonly messageId: string;
  /** The admin deciding. Authenticated by the caller (D-125); not re-checked here. */
  readonly reviewerId: string;
  readonly verdict: ReviewVerdict;
}

/**
 * FR-7.3 (D-152) — an admin reviews a message moderation retracted.
 *
 * - **approved** — the removal was right. Recorded; the message stays retracted.
 * - **rejected** — the removal is doubted, with a reason. Recorded. Only the
 *   reason `wrongRetraction` ("the message was fine") also **restores** the
 *   message; the other reasons leave it retracted (`restoresMessage`).
 * - **pending** — the reviewer withdraws an earlier verdict, so a restore is
 *   reversed: the message is retracted again with the original reason.
 *
 * The decision is **idempotent**: the same verdict as the newest review answers
 * that review without writing a second row. A different verdict appends a row;
 * history is never rewritten. Only a message that is, or was restored from, a
 * moderation retraction can be reviewed — a sender's own retraction is theirs
 * (FR-5.6), so it answers `NOT_FOUND`, the same as an unknown id.
 */
export const reviewModeration = async (
  ports: { messages: MessageRepository; reviews: ModerationReviewRepository; clock: Clock },
  input: ReviewModerationInput,
): Promise<Result<ModerationReview, AppError>> => {
  const message = await ports.messages.findById(input.messageId);
  if (!message.ok) return message;
  if (isDeleted(message.value)) return err(notFound('moderation entry'));

  const latest = await ports.reviews.latest(input.messageId);
  if (!latest.ok) return latest;

  const hidden = isModerationRetraction(message.value);
  // Restored by an earlier review and not retracted since (by anyone).
  const restoredEarlier = latest.value?.restored === true && !isRetracted(message.value);
  if (!hidden && !restoredEarlier) return err(notFound('moderation entry'));

  if (latest.value !== null && sameVerdict(latest.value.verdict, input.verdict)) return ok(latest.value);

  // What the retraction was: the message's own copy while it is hidden, else the
  // snapshot the restoring review took.
  const retractedAt = hidden ? message.value.retractedAt?.toISOString() : latest.value?.retractedAt;
  const retractedReason = hidden ? message.value.retractedReason : latest.value?.retractedReason;
  if (retractedAt === undefined || retractedReason === undefined || retractedReason === null) {
    return err(appError(ErrorCode.Internal, 'moderation retraction snapshot is missing'));
  }

  const wantRestored = restoresMessage(input.verdict);
  const effect: ReviewEffect =
    wantRestored && hidden ? 'restore' : !wantRestored && !hidden ? 'retract' : 'none';

  const now = ports.clock.now();
  const review: ModerationReview = {
    id: uuidv7(),
    messageId: input.messageId,
    reviewerId: input.reviewerId,
    verdict: input.verdict,
    restored: wantRestored,
    retractedAt,
    retractedReason,
    decidedAt: now,
  };
  const recorded = await ports.reviews.record(review, effect, now);
  if (!recorded.ok) return recorded;
  return ok(review);
};
