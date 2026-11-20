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

/**
 * `GET|POST /api/v1/admin/moderation/terms`, `PUT|DELETE /api/v1/admin/moderation/terms/:id` —
 * admin only (FR-7.1, D-187): the banned-term list. A message (or an edit, or a forward) that
 * contains an active term is refused and never stored.
 *
 * Matching is by whole words (D-187): the term's words must appear consecutively in the text,
 * case ignored, `đ` read as `d` (so `dm` also catches `đm`); a phrase of two or more words also
 * matches with accents dropped. `scam` does not catch `scammer`. The built-in terms are
 * unchanged substrings (D-116). Built-in terms (`builtin: true`, D-116) are code: listed, never
 * editable (`id` is `builtin:<term>`). `POST` answers 201 with the term; a duplicate of a live
 * or built-in term answers 409; a term outside the limits answers 400. `PUT` renames in place
 * (404, 409 as above). `DELETE` answers 204 (404 for an unknown id). `PUT` and `DELETE` on a
 * built-in id answer 409 "built-in terms are read-only".
 */
export interface BannedTermDto {
  readonly id: string;
  readonly term: string;
  readonly builtin: boolean;
  /** Null for a built-in term. */
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

export interface BannedTermListDto {
  /** Built-in terms first, then the editable ones oldest first. */
  readonly items: readonly BannedTermDto[];
  readonly limits: {
    readonly minLength: number;
    readonly maxLength: number;
    readonly maxTerms: number;
  };
}

export interface BannedTermRequest {
  readonly term: string;
}
