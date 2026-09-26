import type { AppError, Result } from '@ott/kernel';

/**
 * De-duplication for a consumer that may see the same event more than once
 * (SQS delivers at least once, and three consumers share the bus — AGENTS
 * rule 9, D-56). Keyed `(eventId, handler)`, never `eventId` alone, so this
 * consumer's own bookkeeping never collides with notification's or
 * analytics' — they insert into the same shared table under their own
 * handler name.
 */
export interface ProcessedEventsRepository {
  /** Whether this pair has already been fully handled. A read; it records nothing. */
  hasProcessed(eventId: string, handler: string): Promise<Result<boolean, AppError>>;

  /**
   * Inserts `(eventId, handler)` if absent, resolving `true` when it was this
   * call that inserted it.
   *
   * **Act, then mark** — and this is the opposite of what this consumer used
   * to do. It marked first, and that was a hole rather than a trade-off: when
   * the retraction then failed, the record was reported as a batch item
   * failure and redelivered, the redelivery found the event already marked and
   * returned *success*, and SQS deleted the message. The violating message
   * stayed up, nothing reached the DLQ, and every gate said the batch had been
   * handled. The docstring that used to live here claimed recovery was "the
   * DLQ, not an automatic retry", which was not true of the code it described.
   *
   * Marking after the effect makes at-least-once delivery safe instead of
   * merely quiet. The cost is that a duplicate delivery may retract a message
   * that is already retracted, which is why chat's retraction is idempotent and
   * keeps the *first* retraction's reason.
   */
  markProcessed(eventId: string, handler: string): Promise<Result<boolean, AppError>>;
}

/**
 * What this consumer needs from chat to carry out FR-7.2 — **not** a write
 * to chat's own tables (rule 4 forbids reaching into `chat/internal/`, and
 * the ticket asks for the same use case a user's own retraction would call).
 *
 * Chat exposes this as `PATCH /conversations/:id/messages/:messageId`, the
 * same use case a user's own retraction calls (FR-5.6) with a different
 * permission check. Moderation authenticates as a *service* rather than as a
 * person (D-115) — it has no Supabase account and should not be given one.
 *
 * **Idempotent at the far end**: a second retraction of the same message
 * succeeds and leaves the first one's reason in place, which is what makes
 * "act, then mark" above safe.
 */
export interface RetractionClient {
  retract(conversationId: string, messageId: string, reason: string): Promise<Result<void, AppError>>;
}
