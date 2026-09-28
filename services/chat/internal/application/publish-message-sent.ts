import { uuidv7, type Clock } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { Message } from '@chat/domain/message.js';
import type { EventPublisher } from './ports.js';

/** Never re-derived by a consumer (contract/events/message-sent.ts): only `text` has a body worth previewing. */
const PREVIEW_MAX_CHARS = 140;

export function buildPreview(message: Message): string {
  if (message.kind.value !== 'text') return '';
  return message.body.length > PREVIEW_MAX_CHARS
    ? `${message.body.slice(0, PREVIEW_MAX_CHARS)}…`
    : message.body;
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
  const event: ChatEvent = {
    type: 'MessageSent',
    eventId: uuidv7(),
    occurredAt: clock.now().toISOString(),
    messageId: message.id,
    conversationId: message.conversationId,
    senderId: message.senderId,
    kind: message.kind.value,
    preview: buildPreview(message),
  };
  await events.publish(event).catch(() => {
    // The port says a failed publish returns a failed `Result`; this guards
    // the one thing that contract does not cover — an adapter that throws.
  });
}
