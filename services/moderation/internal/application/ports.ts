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
  /**
   * Inserts `(eventId, handler)` if absent. Resolves `true` the first time
   * this pair is seen — the caller must act. Resolves `false` when it has
   * already been inserted — a retry of an already-handled delivery, and the
   * caller must skip acting again.
   *
   * **Insert-before-act**: called before the retraction call below, never
   * after. If the retraction call itself then fails, a redelivery of the
   * same event sees `false` here and will not retry it automatically — the
   * same accepted trade-off every insert-before-act consumer in this system
   * makes (AGENTS rule 9's docstring). Recovery from that is the DLQ, not an
   * automatic retry.
   */
  markProcessed(eventId: string, handler: string): Promise<Result<boolean, AppError>>;
}

/**
 * What this consumer needs from chat to carry out FR-7.2 — **not** a write
 * to chat's own tables (rule 4 forbids reaching into `chat/internal/`, and
 * the ticket asks for the same use case a user's own retraction would call).
 *
 * Nothing implements this against a real chat yet: `chat` does not expose a
 * retraction endpoint (FR-5.6 was never built — see the follow-up ticket
 * this PR links). The HTTP adapter here calls the endpoint chat is expected
 * to grow; until it does, `retract` fails with a `NotFound`/`Internal`
 * `AppError` against a real deployment, which is exactly what should happen
 * rather than silently pretending to succeed.
 */
export interface RetractionClient {
  retract(conversationId: string, messageId: string, reason: string): Promise<Result<void, AppError>>;
}
