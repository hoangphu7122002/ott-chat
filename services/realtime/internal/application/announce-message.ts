import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { MessageDto } from '@chat/contract/api/message.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { Connection } from '@realtime/domain/connection.js';
import type { ConnectionPoster, ConnectionRepository, MembershipRepository } from './ports.js';

export interface AnnounceMessageInput {
  readonly conversationId: string;
  readonly message: MessageDto;
}

/**
 * Fan-out for a message already committed by chat's `sendMessage` (release
 * #4, T3 — moved here in T7 once T1 gave publishing a queue instead of an
 * inline call). The socket is a delivery optimisation, never the system of
 * record (D-110): this function's own `Result` only ever reflects a failure
 * to *read* who to tell — membership or connection lookup — never a failure
 * to push a frame.
 *
 * ```
 * memberships.listMembers(conversationId)   ← chat's own table, cross-schema read
 *   → connections.listForUsers(memberIds)
 *   → post to each; forget the ones that fail
 * ```
 *
 * Membership is read fresh, right now — not filtered by this message's
 * `seq` — so a member who joined *after* `seq` still receives it (they are a
 * member now; history is a different concern) and a removed member receives
 * nothing (FR-2.4, AGENTS rule 12: never a replicated copy). Because the
 * sender is themselves a member, every connection `listForUsers` returns for
 * them — their other devices included — receives the announcement too
 * (FR-9.1).
 */
export const announceMessage = async (
  ports: {
    memberships: MembershipRepository;
    connections: ConnectionRepository;
    poster: ConnectionPoster;
  },
  input: AnnounceMessageInput,
): Promise<Result<void, AppError>> => {
  const members = await ports.memberships.listMembers(input.conversationId);
  if (!members.ok) return members;

  const memberIds = members.value.map((member) => member.userId);
  const connections = await ports.connections.listForUsers(memberIds);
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
