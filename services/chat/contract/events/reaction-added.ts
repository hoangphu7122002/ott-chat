import type { EventEnvelope } from './envelope.js';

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
}
