import type { EventEnvelope } from './envelope.js';

/**
 * A member's **delivery** position moved forward (FR-3.7, D-165) — published by
 * `markDelivered` only when the stored `last_delivered_seq` actually advanced,
 * never for a replay or a lower `seq`.
 *
 * "Delivered" is a device's acknowledgement that it has **stored** the message
 * (GLOSSARY "Delivered"), so this is the second tick under the sender's newest
 * message. It mirrors `ReadAdvancedEvent` on purpose: one mark per member, a
 * high-water mark and not a delta, so a client that missed a frame is corrected
 * by the next one.
 *
 * **Consumed by `realtime` alone**, which rebroadcasts it as a `DeliveredFrame`
 * to the *other* members. `notification` and `analytics` ignore it. A read
 * (`ReadAdvanced`) also lifts the delivery mark, but that is **not** announced
 * here: the read frame already says it, and the client applies the same
 * "read implies delivered" rule to it.
 *
 * Silenced across a block in a direct conversation, exactly like a read
 * receipt (D-159): the mark still moves for its owner, nothing is published.
 */
export interface DeliveredAdvancedEvent extends EventEnvelope {
  readonly type: 'DeliveredAdvanced';
  readonly conversationId: string;
  /** Whose mark moved. */
  readonly userId: string;
  /** Where it is now. */
  readonly lastDeliveredSeq: number;

  /**
   * D-129 — every current member of the conversation, added by the publisher
   * from chat's store (adapters/outbound/store/event-enricher.ts), never by a
   * use case. Optional only so a thin draft type-checks before enrichment.
   */
  readonly memberIds?: readonly string[];
}
