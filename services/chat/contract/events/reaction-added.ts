import type { EventEnvelope } from './envelope.js';
import type { ReactionRowDto } from './reaction-row.js';

/**
 * Published after a reaction is recorded (release #5, T0, FR-8.2). Same rule
 * as `MessageSentEvent`: the notification consumer (T2) must be able to act
 * without reading chat's tables, so this carries `recipientId` — the
 * reacted-to message's sender — directly, rather than making a consumer look
 * up the message to find out who to notify.
 *
 * `reaction` is the **code** (`heart`), never the character (`❤️`) —
 * GLOSSARY.md "Reaction": a stored character is a rendering decision frozen
 * into data, and it cannot be counted by type (FR-6.5).
 */
export interface ReactionAddedEvent extends EventEnvelope {
  readonly type: 'ReactionAdded';
  readonly messageId: string;
  readonly conversationId: string;
  readonly reactorId: string;
  readonly recipientId: string;
  readonly reaction: string;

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

  /**
   * D-193, FR-8.7 — who may be sent a phone notification of this reaction: the message's owner
   * (`recipientId`) unless they are the reactor, are no longer a member, have muted the conversation
   * or have a block with the reactor. Decided by chat, which owns mutes and blocks (D-129); at most
   * one id. Absent on an event published before D-193: `notification` then sends no push.
   */
  readonly pushAudienceIds?: readonly string[];
  /** D-193 — the reactor's display name for the notification title; `null` when chat has none. */
  readonly reactorName?: string | null;
}
