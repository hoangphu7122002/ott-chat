import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { DeliveredAdvancedEvent } from '@chat/contract/events/delivered-advanced.js';
import { HANDLER_NAME, type ConnectionPoster, type ConnectionRepository, type EventStore } from './ports.js';

/**
 * The realtime consumer's job for `DeliveredAdvanced` (FR-3.7, D-165): one
 * `DeliveredFrame` to every connection of every member **but the one whose
 * mark moved**. Insert-before-act (D-56) — the event is claimed first.
 *
 * Unlike `announceRead`, the acknowledging member's own devices are left out:
 * a read also clears an unread badge on their other devices, but a delivery
 * tells them nothing they do not already hold, and in a direct conversation
 * leaving them out halves the frames for the commonest event on the bus.
 *
 * D-129: the event carries every current member, so nothing is read from chat.
 * A draft without `memberIds` is acknowledged and ignored, not a batch failure.
 * Same "forget and move on" contract as `announceRead` for a dead connection
 * (D-110): a failed push never fails the record.
 */
export async function handleDeliveredAdvanced(
  ports: { events: EventStore; connections: ConnectionRepository; poster: ConnectionPoster },
  event: DeliveredAdvancedEvent,
): Promise<Result<void, AppError>> {
  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return ok(undefined);

  if (event.memberIds === undefined) return ok(undefined);

  const others = event.memberIds.filter((memberId) => memberId !== event.userId);
  if (others.length === 0) return ok(undefined);

  const connections = await ports.connections.listForUsers(others);
  if (!connections.ok) return connections;

  const frame: SocketFrame = {
    type: 'delivered',
    conversationId: event.conversationId,
    userId: event.userId,
    lastDeliveredSeq: event.lastDeliveredSeq,
  };

  await Promise.all(
    connections.value.map(async (connection) => {
      const posted = await ports.poster
        .post(connection.connectionId, frame)
        .catch((): Result<void, AppError> => err(appError(ErrorCode.Internal, 'poster threw')));
      if (!posted.ok) await ports.connections.forget(connection.connectionId);
    }),
  );

  return ok(undefined);
}
