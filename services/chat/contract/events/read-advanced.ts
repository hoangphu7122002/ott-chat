import type { EventEnvelope } from './envelope.js';

/**
 * A member's read position moved **forward** (FR-3.7, FR-9.2) — published by
 * `markRead` only when the stored `last_read_seq` actually advanced, never for
 * a replay or a lower `seq`, so a client re-sending the same mark costs
 * nothing on the bus.
 *
 * **Consumed by `realtime` alone.** It exists so the sender's "Seen by …" (and
 * the reader's own other devices' unread badge) update without a reload.
 * `notification` and `analytics` ignore it, and a read position is not worth a
 * counter: it is a high-water mark, not an activity.
 *
 * Carries `lastReadSeq` — the new mark, not a delta — so a client that missed
 * a frame is corrected by the next one (same reasoning as `ReactionFrame`
 * carrying the whole summary).
 */
export interface ReadAdvancedEvent extends EventEnvelope {
  readonly type: 'ReadAdvanced';
  readonly conversationId: string;
  /** Whose mark moved. */
  readonly readerId: string;
  /** Where it is now. */
  readonly lastReadSeq: number;

  /**
   * D-129 — every current member of the conversation, added by the publisher
   * from chat's store (adapters/outbound/store/event-enricher.ts), never by a
   * use case. Optional only so a thin draft type-checks before enrichment.
   */
  readonly memberIds?: readonly string[];
}
