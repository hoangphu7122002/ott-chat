import type { AppError, Result } from '@ott/kernel';
import type { ReadAdvancedEvent } from '@chat/contract/events/read-advanced.js';
import { announceRead } from './announce-read.js';
import { HANDLER_NAME, type ConnectionPoster, type ConnectionRepository, type EventStore } from './ports.js';

/**
 * The realtime consumer's job for `ReadAdvanced` (FR-3.7): give `announceRead`
 * a caller. Insert-before-act (D-56) — the event is claimed first.
 *
 * D-129: the event carries every current member, so nothing is read from chat.
 * A draft without `memberIds` is acknowledged and ignored, not a batch failure.
 */
export async function handleReadAdvanced(
  ports: { events: EventStore; connections: ConnectionRepository; poster: ConnectionPoster },
  event: ReadAdvancedEvent,
): Promise<Result<void, AppError>> {
  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return { ok: true, value: undefined };

  if (event.memberIds === undefined) return { ok: true, value: undefined };

  return announceRead(ports, {
    conversationId: event.conversationId,
    readerId: event.readerId,
    lastReadSeq: event.lastReadSeq,
    memberIds: event.memberIds,
  });
}
