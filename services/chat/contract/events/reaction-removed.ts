import type { EventEnvelope } from './envelope.js';
import type { ReactionRowDto } from './reaction-row.js';

/**
 * A reactor took their reaction back (FR-5.5).
 *
 * ### Why this exists rather than reusing `ReactionAdded`
 *
 * Release #7 published a `ReactionAdded` with `reaction: ''` for a removal.
 * The reasoning was sound **for one consumer**: `realtime` rebroadcasts the
 * message's whole reaction summary regardless of what changed, so the event's
 * only job there is "something changed, here is who to tell", and the code is
 * never read.
 *
 * It was wrong for the other two, and the bus exists precisely so a publisher
 * does not have to know that:
 *
 * - **`analytics`** incremented `reactions_given` and wrote a
 *   `daily_reactions` row keyed on the empty string — so removals counted as
 *   reactions and FR-6.5 grew a category that is not a reaction. Release #8
 *   found three of them in dev, inflating "by content type" from 3 to 6.
 * - **`notification`** told the message's owner that someone had reacted to
 *   their message, because `shouldNotifyReaction` only filters a
 *   self-reaction. Taking a reaction back sent a notification saying the
 *   opposite of what happened.
 *
 * An event names what happened. Shaping it around what one subscriber needs
 * is a coupling the bus was adopted to remove, and it does not announce
 * itself — every test stayed green through both defects.
 *
 * ### Note there is no `reaction` field
 *
 * Deliberate. Nothing needs it: `realtime` re-reads the summary, and the two
 * consumers that would have been tempted to use it should be ignoring this
 * event entirely. A field nobody reads is a field someone eventually reads.
 */
export interface ReactionRemovedEvent extends EventEnvelope {
  readonly type: 'ReactionRemoved';
  readonly messageId: string;
  readonly conversationId: string;
  /** Who took their reaction back. */
  readonly reactorId: string;
  /** The message's owner — carried so a consumer never has to read chat's tables to find them. */
  readonly recipientId: string;

  /**
   * D-129 — what a consumer needs to act without reading chat's tables, which
   * live in chat's own database. Added by the publisher from chat's store at
   * publish time (adapters/outbound/store/event-enricher.ts), never by a use
   * case. Optional only so an event published before the cut-over still
   * parses; every event chat publishes now carries them.
   */
  /** Every reaction on the message after this change: who, and which code. */
  readonly reactions?: readonly ReactionRowDto[];
  /** Every current member of the conversation. */
  readonly memberIds?: readonly string[];
}
