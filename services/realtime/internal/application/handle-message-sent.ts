import type { AppError, Result } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { announceMessage } from './announce-message.js';
import { HANDLER_NAME, type ConnectionPoster, type ConnectionRepository, type EventStore } from './ports.js';

/**
 * The realtime consumer's one job: give `announceMessage` a caller.
 * Insert-before-act (D-56): the event is claimed before anything else, so a
 * crash between claiming and announcing is retried from scratch — never
 * claim after acting.
 *
 * D-129: chat owns its own database and nobody else reads it, so the event
 * carries what fan-out needs — `message` (the exact `MessageDto` the HTTP
 * route returns, release #4 T0's contract) and `memberIds`.
 *
 * Two acknowledged no-ops, neither a batch failure:
 * - no `message` — deleted before publish (what a null `findById` used to
 *   mean), or an old thin event published before the cut-over;
 * - no `memberIds` — an old thin event; there is nobody to address.
 */
export async function handleMessageSent(
  ports: { events: EventStore; connections: ConnectionRepository; poster: ConnectionPoster },
  event: MessageSentEvent,
): Promise<Result<void, AppError>> {
  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return { ok: true, value: undefined };

  if (event.message === undefined || event.memberIds === undefined) return { ok: true, value: undefined };

  return announceMessage(ports, { message: event.message, memberIds: event.memberIds });
}
