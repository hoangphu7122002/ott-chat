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
}

export interface ModerationPageDto {
  readonly items: readonly ModerationEntryDto[];
  readonly nextCursor: string | null;
}
