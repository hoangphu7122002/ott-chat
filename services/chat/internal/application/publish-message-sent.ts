import { uuidv7, type Clock } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import { mentionedUserIds } from '@chat/domain/mention.js';
import type { Message } from '@chat/domain/message.js';
import type { EventPublisher } from './ports.js';

/** Never re-derived by a consumer (contract/events/message-sent.ts): only `text` has a body worth previewing. */
const PREVIEW_MAX_CHARS = 140;

/** FR-5.14 — what a notification of a voice message says: it has no text, and a bare empty line reads as a bug. */
export const VOICE_MESSAGE_PREVIEW = 'Voice message';

/** FR-5.17 — a poll's notification text is its question, so it reads as what it is. */
const POLL_PREVIEW_PREFIX = 'Poll: ';

const truncate = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

export function buildPreview(message: Message): string {
  if (message.kind.value === 'audio') return VOICE_MESSAGE_PREVIEW;
  // The options are checked by the synchronous content policy at send time (tier 1); this
  // preview — which tier 2, moderation, reads — carries the question.
  if (message.kind.value === 'poll') {
    return `${POLL_PREVIEW_PREFIX}${truncate(message.body, PREVIEW_MAX_CHARS - POLL_PREVIEW_PREFIX.length)}`;
  }
  if (message.kind.value !== 'text') return '';
  return truncate(message.body, PREVIEW_MAX_CHARS);
}

/**
 * `MessageSent` for a message that is **already committed** — a user's
 * (`sendMessage`) or a group change's system message (D-121). One builder for
 * both, so a system message is published exactly like any message and it is
 * each consumer's job to ignore it, never the publisher's to shape the event
 * around one of them.
 *
 * Best-effort by the port's own contract (`ports.ts`): `await`ed, so a Lambda
 * cannot freeze mid-publish, and never able to reach the caller's `Result`.
 * A message in the store but never published still shows on the next history
 * read and `/sync` (FR-3.6).
 */
export async function publishMessageSent(
  events: EventPublisher | undefined,
  clock: Clock,
  message: Message,
): Promise<void> {
  if (events === undefined) return;
  const mentioned = mentionedUserIds(message.mentions);
  const event: ChatEvent = {
    type: 'MessageSent',
    eventId: uuidv7(),
    occurredAt: clock.now().toISOString(),
    messageId: message.id,
    conversationId: message.conversationId,
    senderId: message.senderId,
    kind: message.kind.value,
    preview: buildPreview(message),
    // FR-5.13. Only on a message that mentions someone, so an ordinary event is unchanged.
    ...(mentioned.length === 0 ? {} : { mentionedUserIds: mentioned }),
  };
  await events.publish(event).catch(() => {
    // The port says a failed publish returns a failed `Result`; this guards
    // the one thing that contract does not cover — an adapter that throws.
  });
}

/**
 * `MessageEdited` for an edit that is **already committed** (FR-5.12). Same
 * best-effort contract as `publishMessageSent`: awaited so a Lambda cannot
 * freeze mid-publish, never able to reach the caller's `Result`. A client that
 * missed it converges through `/sync`, because the edit bumped `changed_seq`
 * (FR-9.3) — the socket is a delivery optimisation, not the record (D-110).
 */
export async function publishMessageEdited(
  events: EventPublisher | undefined,
  clock: Clock,
  message: Message,
): Promise<void> {
  if (events === undefined) return;
  const event: ChatEvent = {
    type: 'MessageEdited',
    eventId: uuidv7(),
    occurredAt: clock.now().toISOString(),
    messageId: message.id,
    conversationId: message.conversationId,
    senderId: message.senderId,
  };
  await events.publish(event).catch(() => {
    // Adapter threw rather than returned a failed `Result`: still not the caller's problem.
  });
}

/**
 * `MessageRetracted` for a retraction that is **already committed** (FR-5.6,
 * FR-7.2, BUG-009). Same best-effort contract as `publishMessageEdited`. A fresh
 * `eventId` per retraction that actually happened; the use case does not call
 * this for an already-retracted message, so a retry of the request announces
 * nothing, and a redelivery of this event is absorbed by each consumer's
 * `(eventId, handler)` claim (D-56).
 */
export async function publishMessageRetracted(
  events: EventPublisher | undefined,
  clock: Clock,
  message: Message,
): Promise<void> {
  if (events === undefined) return;
  const event: ChatEvent = {
    type: 'MessageRetracted',
    eventId: uuidv7(),
    occurredAt: clock.now().toISOString(),
    messageId: message.id,
    conversationId: message.conversationId,
    seq: message.seq,
    ...(message.retractedBy === null ? {} : { retractedBy: message.retractedBy }),
    ...(message.retractedReason === null ? {} : { reason: message.retractedReason }),
  };
  await events.publish(event).catch(() => {
    // Adapter threw rather than returned a failed `Result`: still not the caller's problem.
  });
}
