import type { AppError, Result } from '@ott/kernel';
import type { ContentCountColumn } from '@analytics/domain/message-kind.js';

/** This consumer's own name in `public.processed_events` (D-56, FR-6.7). */
export const HANDLER = 'analytics';

/**
 * The SQS idempotency ledger shared by every consumer (D-56). Keyed
 * `(event_id, handler)`, never `event_id` alone: three consumers see the same
 * event, and a key of `event_id` alone would let whichever ran first suppress
 * the other two.
 *
 * `claim` is the insert: it returns `true` the first time this pair is seen,
 * and `false` on a replay — `ON CONFLICT DO NOTHING` recognising "I have
 * already done this" (NFR-5). The use case must call this **before** acting,
 * never after.
 */
export interface ProcessedEvents {
  claim(eventId: string, handler: string): Promise<Result<boolean, AppError>>;
}

/**
 * What the analytics consumer needs from `analytics.daily_*` (FR-6.1, FR-6.3,
 * FR-6.5). Every method is a plain increment — the caller has already decided
 * *whether* to call it (that is `ProcessedEvents.claim`'s job), so a repeated
 * call here would double-count. `ON CONFLICT ... DO UPDATE SET x = x + 1` is
 * what makes each individual call safe to run concurrently with itself, but it
 * is not idempotent on its own — pairing it with `claim` is what makes FR-6.7
 * hold.
 */
export interface AnalyticsRepository {
  /** FR-6.1, FR-6.3 — bumps `messages_sent` and the kind-specific column for `(day, userId)`. */
  incrementUserActivity(day: string, userId: string, column: ContentCountColumn): Promise<Result<void, AppError>>;
  /** FR-6.5's other half — the reactor's own daily activity row. */
  incrementReactionsGiven(day: string, userId: string): Promise<Result<void, AppError>>;
  /** FR-6.5 — `analytics.daily_reactions`, keyed by the reaction *code*, never the character. */
  incrementReactionCount(day: string, reaction: string): Promise<Result<void, AppError>>;
}
