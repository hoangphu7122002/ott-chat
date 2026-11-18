import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { ConnectionPoster, ConnectionRepository } from './ports.js';

export interface AnnounceReadInput {
  readonly conversationId: string;
  /** Whose read position moved. */
  readonly readerId: string;
  readonly lastReadSeq: number;
  /** Every current member — carried by the event (D-129). */
  readonly memberIds: readonly string[];
}

/**
 * Fan-out for a read position already committed by chat's `markRead`
 * (FR-3.7). Same shape as `announceReaction`: this function's own `Result`
 * reflects only a failure to look up connections, never a failure to push a
 * frame (D-110).
 *
 * ```
 * input.memberIds                    ← carried by the event (D-129)
 *   → connections.listForUsers(memberIds)
 *   → post one ReadFrame per connection
 * ```
 *
 * **Every member's connections, the reader's own included.** The sender needs
 * the frame to update "Seen by …"; the reader's *other devices* need it so
 * their unread badge clears. The frame is identical for every recipient — it
 * says who read and how far, and nothing in it depends on who is looking — so
 * unlike `announceReaction` there is no per-recipient computation.
 */
export const announceRead = async (
  ports: { connections: ConnectionRepository; poster: ConnectionPoster },
  input: AnnounceReadInput,
): Promise<Result<void, AppError>> => {
  const connections = await ports.connections.listForUsers(input.memberIds);
  if (!connections.ok) return connections;

  const frame: SocketFrame = {
    type: 'read',
    conversationId: input.conversationId,
    userId: input.readerId,
    lastReadSeq: input.lastReadSeq,
  };

  await Promise.all(
    connections.value.map(async (connection) => {
      const posted = await ports.poster
        .post(connection.connectionId, frame)
        .catch((): Result<void, AppError> => err(appError(ErrorCode.Internal, 'poster threw')));
      // Same "forget and move on" contract as `announceMessage`.
      if (!posted.ok) await ports.connections.forget(connection.connectionId);
    }),
  );

  return ok(undefined);
};
