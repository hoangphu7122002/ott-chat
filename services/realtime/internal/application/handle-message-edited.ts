import type { AppError, Result } from '@ott/kernel';
import type { MessageEditedEvent } from '@chat/contract/events/message-edited.js';
import { announceMessage } from './announce-message.js';
import { HANDLER_NAME, type ConnectionPoster, type ConnectionRepository, type EventStore } from './ports.js';

/**
 * FR-5.12 — tell every open client that a message's text changed, so it
 * changes live. The frame is the ordinary `message` frame carrying the edited
 * `MessageDto`: the client's `merge` replaces the message it holds under that id,
 * so nothing here is edit-specific beyond which event arrived.
 *
 * Insert-before-act (D-56), exactly as `handleMessageSent`: the event is claimed
 * first, so a crash between claiming and announcing is retried from scratch. The
 * claim key is `(eventId, handler)`, so a redelivery of this event announces
 * once, and a second edit — a different event — announces again.
 *
 * No `message` (deleted or retracted-and-gone before publish) or no `memberIds`
 * (a thin event): acknowledged and ignored, not a batch failure. Offline clients
 * converge through `/sync` — the edit bumped `changed_seq` (FR-9.3) — so a
 * missed push is a delay, never a lost edit.
 */
export async function handleMessageEdited(
  ports: { events: EventStore; connections: ConnectionRepository; poster: ConnectionPoster },
  event: MessageEditedEvent,
): Promise<Result<void, AppError>> {
  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return { ok: true, value: undefined };

  if (event.message === undefined || event.memberIds === undefined) return { ok: true, value: undefined };

  return announceMessage(ports, { message: event.message, memberIds: event.memberIds });
}
