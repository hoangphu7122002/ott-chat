import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { ReactionSummaryDto } from '@chat/contract/api/message.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { ConnectionPoster, ConnectionRepository, ReactionRow } from './ports.js';

export interface AnnounceReactionInput {
  readonly conversationId: string;
  readonly messageId: string;
  /** Every current member — carried by the event (D-129). */
  readonly memberIds: readonly string[];
  /** Every reaction on the message after the change — carried by the event (D-129). */
  readonly reactions: readonly ReactionRow[];
}

/**
 * Fan-out for a reaction change already committed by chat's `setReaction` /
 * `removeReaction`. Same shape as `announceMessage`: this function's own
 * `Result` reflects only a failure to look up connections, never a failure to
 * push a frame (D-110).
 *
 * ```
 * input.memberIds, input.reactions   ← carried by the event (D-129)
 *   → connections.listForUsers(memberIds)
 *   → post one ReactionFrame per connection, grouped and counted **per recipient**
 * ```
 *
 * **`ReactionFrame` carries the message's whole current summary, never a
 * delta** (`contract/api/socket.ts`) — a client that missed a frame cannot
 * reconstruct a count from deltas. The event carries every reactor after the
 * change, so the summary is rebuilt from it, not from what changed.
 *
 * **`mine` is computed once per recipient, not once for the whole fan-out.**
 * `ReactionSummaryDto.mine` means "did *this reader* react", and every
 * member gets their own connections and their own `mine`.
 */
export const announceReaction = async (
  ports: { connections: ConnectionRepository; poster: ConnectionPoster },
  input: AnnounceReactionInput,
): Promise<Result<void, AppError>> => {
  const connections = await ports.connections.listForUsers(input.memberIds);
  if (!connections.ok) return connections;

  await Promise.all(
    connections.value.map((connection) => {
      const frame: SocketFrame = {
        type: 'reaction',
        conversationId: input.conversationId,
        messageId: input.messageId,
        reactions: summarise(input.reactions, connection.userId),
      };
      return postOrForget(ports, connection.connectionId, frame);
    }),
  );

  return ok(undefined);
};

/** Same "forget and move on" contract `announceMessage`'s own `postOrForget` follows. */
async function postOrForget(
  ports: { connections: ConnectionRepository; poster: ConnectionPoster },
  connectionId: string,
  frame: SocketFrame,
): Promise<void> {
  const posted = await ports.poster
    .post(connectionId, frame)
    .catch((): Result<void, AppError> => err(appError(ErrorCode.Internal, 'poster threw')));

  if (!posted.ok) {
    await ports.connections.forget(connectionId);
  }
}

/** Groups raw `(userId, code)` rows by code, counting each and marking `callerId`'s own. */
function summarise(rows: readonly ReactionRow[], callerId: string): ReactionSummaryDto[] {
  const byCode = new Map<string, { count: number; mine: boolean }>();
  for (const row of rows) {
    const existing = byCode.get(row.code) ?? { count: 0, mine: false };
    byCode.set(row.code, { count: existing.count + 1, mine: existing.mine || row.userId === callerId });
  }
  return [...byCode.entries()].map(([code, { count, mine }]) => ({ code, count, mine }));
}
