import type { AppError, Result } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';

/** This consumer's own name in `public.processed_events` (D-56, FR-6.7). */
export const HANDLER = 'analytics';

/**
 * Rolls one chat event into `analytics.daily_*`, exactly once (FR-6.7).
 *
 * `apply` claims `(event.eventId, HANDLER)` in `public.processed_events`
 * (D-56) **and** performs every increment the event implies, as a single
 * unit: `'duplicate'` when the claim was already taken, `'applied'` when this
 * call did the work.
 *
 * This is one method, not "claim" plus separate per-table increments, on
 * purpose. A `ReactionAdded` touches two tables; if the claim and the two
 * increments were three independent calls, a failure between the claim and
 * the second increment would leave the event marked done with one of its two
 * effects silently missing — the claim succeeded, so a retry would see
 * `'duplicate'` and skip the write that never happened. There would be no
 * error, no failed batch item, just a total that is permanently one short.
 * A single method lets the adapter make the claim and every increment one
 * Postgres transaction: a failure partway rolls the claim back too, so a
 * retry redoes the whole event rather than silently finishing half of it.
 */
export interface AnalyticsWriter {
  apply(event: ChatEvent): Promise<Result<'applied' | 'duplicate', AppError>>;
}
