import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { MessageDto } from '@chat/contract/api/message.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { Connection } from '@realtime/domain/connection.js';
import type { ConnectionPoster, ConnectionRepository } from './ports.js';

export interface AnnounceMessageInput {
  readonly message: MessageDto;
  /** Every current member, the sender included — carried by the event (D-129). */
  readonly memberIds: readonly string[];
}

/**
 * Fan-out for a message already committed by chat's `sendMessage`. The socket
 * is a delivery optimisation, never the system of record (D-110): this
 * function's own `Result` only ever reflects a failure to *look up
 * connections*, never a failure to push a frame.
 *
 * ```
 * input.memberIds   ← carried by the event (D-129), never read from chat
 *   → connections.listForUsers(memberIds)
 *   → post to each; forget the ones that fail
 * ```
 *
 * `memberIds` is chat's membership at publish time, not filtered by this
 * message's `seq` — so a member who joined *after* `seq` still receives it
 * and a removed member receives nothing (FR-2.4). Because the sender is
 * themselves a member, every connection `listForUsers` returns for them —
 * their other devices included — receives the announcement too (FR-9.1).
 */
export const announceMessage = async (
  ports: { connections: ConnectionRepository; poster: ConnectionPoster },
  input: AnnounceMessageInput,
): Promise<Result<void, AppError>> => {
  const connections = await ports.connections.listForUsers(input.memberIds);
  if (!connections.ok) return connections;

  const frame: SocketFrame = { type: 'message', message: input.message };
  await Promise.all(connections.value.map((connection) => postOrForget(ports, connection, frame)));

  return ok(undefined);
};

/**
 * A stale connection is expected, not exceptional (see `ConnectionPoster`). A
 * `post` may also throw outright — an adapter bug is still not this use
 * case's business to fail the fan-out over — so a throw is folded into the
 * same "forget and move on" path as a `Result` failure. Shared with
 * `announceReaction` in spirit, not in code: each builds its own frame, this
 * is the last step both take with it.
 */
async function postOrForget(
  ports: { connections: ConnectionRepository; poster: ConnectionPoster },
  connection: Connection,
  frame: SocketFrame,
): Promise<void> {
  const posted = await ports.poster
    .post(connection.connectionId, frame)
    .catch((): Result<void, AppError> => err(appError(ErrorCode.Internal, 'poster threw')));

  if (!posted.ok) {
    await ports.connections.forget(connection.connectionId);
  }
}
