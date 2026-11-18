/**
 * `GET /api/v1/admin/moderation?limit=&cursor=` — admin only (D-126): the
 * messages moderation retracted (FR-7.2), newest first. A moderation
 * retraction is one with `retracted_by IS NULL` and a reason; a sender's own
 * retraction (FR-5.6) is not listed. `body` is the original text, kept so an
 * admin can judge the call. It is shown here and nowhere else.
 * `limit` is 1–100 (default 50); `nextCursor` is opaque.
 */
export interface ModerationEntryDto {
  readonly messageId: string;
  readonly conversationId: string;
  /** The group's name, or null for a direct conversation. */
  readonly conversationName: string | null;
  readonly senderId: string;
  readonly senderName: string;
  readonly body: string | null;
  readonly reason: string;
  readonly sentAt: string;
  readonly retractedAt: string;
  /** D-152 — the newest review of this entry, or null when it has none (or it was withdrawn). */
  readonly review: ModerationReviewDto | null;
}

export interface ModerationPageDto {
  readonly items: readonly ModerationEntryDto[];
  readonly nextCursor: string | null;
}

/**
 * `PUT /api/v1/admin/moderation/:messageId/review` — admin only (FR-7.3, D-152):
 * the admin's verdict on a message moderation retracted. Idempotent: the same
 * verdict twice answers the first. 404 for a message that is not (and was not
 * restored from) a moderation retraction.
 *
 * - `approved` — the removal was right; the message stays retracted.
 * - `rejected` — the removal is doubted; `reason` is required. Only
 *   `wrongRetraction` ("the message was fine") also **restores** the message
 *   to its conversation; the other reasons are recorded and leave it retracted.
 * - `pending` — withdraws an earlier verdict (and reverses a restore).
 */
export type ModerationRejectReasonDto = 'wrongRetraction' | 'needsReview' | 'wrongReason' | 'other';

export interface ModerationReviewRequest {
  readonly decision: 'approved' | 'rejected' | 'pending';
  /** Required with `rejected`, refused otherwise. */
  readonly reason?: ModerationRejectReasonDto;
}

/** The newest review of an entry. `restored` is whether the message is back in its conversation. */
export interface ModerationReviewDto {
  readonly decision: 'approved' | 'rejected';
  readonly reason: ModerationRejectReasonDto | null;
  readonly reviewerId: string;
  readonly decidedAt: string;
  readonly restored: boolean;
}

/** The answer to the PUT: the entry's review after the decision — null when it was withdrawn. */
export interface ModerationReviewResultDto {
  readonly messageId: string;
  readonly review: ModerationReviewDto | null;
}
