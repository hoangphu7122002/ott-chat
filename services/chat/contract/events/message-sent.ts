import type { MessageDto } from '@chat/contract/api/message.js';
import type { EventEnvelope } from './envelope.js';

/**
 * Published after a message is committed (release #5, T0). Carries enough
 * that neither consumer planned for this release has to read chat's
 * database back — reaching into another service's tables is what rule 4
 * exists to refuse, so the event has to be self-sufficient instead:
 *
 * - the notification consumer (T2, FR-8.1) needs who sent it, which
 *   conversation, and a preview
 * - the analytics consumer (T3, FR-6.3) needs the content kind; `occurredAt`
 *   on the envelope is the timestamp it rolls up by
 *
 * `preview` is a rendering decision made once, by the publisher that still
 * has the full message body — never re-derived by a consumer, and never the
 * body itself (a document or video has none worth sending).
 *
 * **Not yet settled**: T4 (moderation, FR-7.1) scans the full text, which a
 * truncated `preview` cannot serve. This event does not solve that — adding
 * a `body` field here to satisfy a consumer that is not this release's
 * concern would be guessing at T4's needs before T4 exists. Whoever picks up
 * T4 decides then whether that means a field here (a compatible, additive
 * change to this union member) or a call back into chat's own `contract/api/`
 * to read the message it already has the id for; either is legal under
 * rule 4, since neither reaches into `internal/`.
 */
export interface MessageSentEvent extends EventEnvelope {
  readonly type: 'MessageSent';
  readonly messageId: string;
  readonly conversationId: string;
  readonly senderId: string;
  /**
   * `system` (D-121, release #11) is a group change written as a message. It
   * is published like any message so `realtime` fans it out, and **every
   * other consumer must ignore it explicitly**: it is not content (analytics),
   * has no text to scan (moderation), and nobody is notified about it
   * (notification). Its `preview` is always `''`. A voice message (`audio`,
   * FR-5.14) has no text either, so its `preview` is the label `Voice message`. A `poll`
   * (FR-5.17) previews as `Poll: <question>`, cut to 140 characters.
   */
  readonly kind: 'text' | 'image' | 'video' | 'document' | 'audio' | 'poll' | 'system';
  readonly preview: string;

  /**
   * D-129 — what a consumer needs to act without reading chat's tables, which
   * live in chat's own database. Added by the publisher from chat's store at
   * publish time (adapters/outbound/store/event-enricher.ts), never by a use
   * case. Optional only so an event published before the cut-over still
   * parses; every event chat publishes now carries them.
   */
  readonly message?: MessageDto;
  /** Every current member of the conversation, the sender included. */
  readonly memberIds?: readonly string[];

  /**
   * FR-5.13 — the people this message @mentions (group `text` only), as the
   * publisher read them from the stored message. `notification` gives each a
   * `mention` notification instead of an ordinary `message` one. Additive:
   * absent means nobody is mentioned, and a consumer that predates it simply
   * treats the message as an ordinary one.
   */
  readonly mentionedUserIds?: readonly string[];

  /**
   * D-189 — who may be sent a phone notification for this message: the members who are not the
   * sender, have not muted the conversation and have no block with the sender (either direction).
   * Decided by chat (mutes and blocks are its tables, D-129) and added by the publisher, never a use
   * case. Absent on an event published before D-189 — `notification` then sends no push, which is
   * safe: a push is an extra channel, never the only record.
   */
  readonly pushAudienceIds?: readonly string[];
  /** D-189 — the sender's display name for the notification title; `null` when chat has none. */
  readonly senderName?: string | null;

  /**
   * D-193, FR-8.7 — who may be sent a phone notification **because the message @mentions them**:
   * the mentioned members who are not the sender and have no block with the sender, and who have
   * not muted a *direct* conversation. A mention outranks the **group's** mute, so a member can be
   * here and not in `pushAudienceIds`. `notification` decides per recipient, by their own
   * preferences, whether they get it as a `mention`, as a plain `message` (when they are also in
   * `pushAudienceIds`) or not at all. Absent: nobody is mentioned (or the event predates D-193).
   */
  readonly pushMentionIds?: readonly string[];
  /**
   * D-193, FR-8.7 — on a `system` message only: the members a group change **added** (a
   * `members_added` event's `userIds`, or a new group's founders), minus the actor and anyone with a
   * block with the actor. They get an "added to a group" notification; mutes are not consulted.
   * Absent on every other message.
   */
  readonly pushGroupAddedIds?: readonly string[];
  /** D-193 — the group's name for the "added to a group" title; `null` when it has none. Only set with `pushGroupAddedIds`. */
  readonly conversationName?: string | null;
}
