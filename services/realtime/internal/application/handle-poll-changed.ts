import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { tallyPoll } from '@chat/contract/api/poll.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { PollChangedEvent } from '@chat/contract/events/poll-changed.js';
import { HANDLER_NAME, type ConnectionPoster, type ConnectionRepository, type EventStore } from './ports.js';

/**
 * FR-5.17, D-179 — tell every open client of the conversation that a poll changed
 * (a vote cast, changed or withdrawn, or the poll closed), so its counts move live.
 *
 * Same shape as `handleReactionChanged` + `announceReaction`, and for the same
 * reasons: insert-before-act (D-56); **the whole tally, never a delta**, rebuilt from
 * the event's votes; and `mine` — and, for a poll that is not anonymous, who voted —
 * computed **per recipient**, because every member's frame is their own.
 *
 * For an **anonymous** poll `tallyPoll` omits `voterIds`, so the frame never carries
 * what the poll promised not to show. (The event on the bus does carry `votes`: it is
 * chat's internal bus, and a consumer other than realtime must ignore it.)
 *
 * No `message.poll` (retracted before publish), `votes` or `memberIds` (a thin event):
 * acknowledged and ignored, not a batch failure. Offline clients converge through
 * `/sync` — a vote and a close both bump `changed_seq` (FR-9.3).
 */
export async function handlePollChanged(
  ports: { events: EventStore; connections: ConnectionRepository; poster: ConnectionPoster },
  event: PollChangedEvent,
): Promise<Result<void, AppError>> {
  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return ok(undefined);

  const base = event.message?.poll;
  if (base === undefined || event.votes === undefined || event.memberIds === undefined) return ok(undefined);
  const { votes } = event;

  const connections = await ports.connections.listForUsers(event.memberIds);
  if (!connections.ok) return connections;

  await Promise.all(
    connections.value.map(async (connection) => {
      const frame: SocketFrame = {
        type: 'poll',
        conversationId: event.conversationId,
        messageId: event.messageId,
        poll: tallyPoll(base, votes, connection.userId),
      };
      // The same "forget and move on" contract `announceMessage`'s `postOrForget` follows (D-110).
      const posted = await ports.poster
        .post(connection.connectionId, frame)
        .catch((): Result<void, AppError> => err(appError(ErrorCode.Internal, 'poster threw')));
      if (!posted.ok) await ports.connections.forget(connection.connectionId);
    }),
  );

  return ok(undefined);
}
