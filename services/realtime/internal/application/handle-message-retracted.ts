import type { AppError, Result } from '@ott/kernel';
import type { MessageRetractedEvent } from '@chat/contract/events/message-retracted.js';
import { announceMessage } from './announce-message.js';
import { HANDLER_NAME, type ConnectionPoster, type ConnectionRepository, type EventStore } from './ports.js';

/**
 * FR-5.6 / FR-7.2, BUG-009 — tell every open client that a message was
 * retracted, so the words leave their screen now instead of at the next reload.
 * The frame is the ordinary `message` frame carrying the retracted `MessageDto`
 * (`retractedAt` set, `body` withheld): a client that already holds the message
 * replaces it under that id, and an old client that knows nothing about
 * retraction applies it as it would any updated message. Nothing here is
 * retraction-specific beyond which event arrived — the sender's other devices
 * are members, so they receive it too.
 *
 * Insert-before-act (D-56), exactly as `handleMessageEdited`: the event is claimed
 * first, keyed `(eventId, handler)`, so a redelivery announces once.
 *
 * No `message` or no `memberIds` (a thin event): acknowledged and ignored, not a
 * batch failure. Offline clients converge through `/sync` — a retraction bumps
 * `changed_seq` (FR-9.3) — so a missed push is a delay, never a lost retraction.
 */
export async function handleMessageRetracted(
  ports: { events: EventStore; connections: ConnectionRepository; poster: ConnectionPoster },
  event: MessageRetractedEvent,
): Promise<Result<void, AppError>> {
  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return { ok: true, value: undefined };

  if (event.message === undefined || event.memberIds === undefined) return { ok: true, value: undefined };

  return announceMessage(ports, { message: event.message, memberIds: event.memberIds });
}
