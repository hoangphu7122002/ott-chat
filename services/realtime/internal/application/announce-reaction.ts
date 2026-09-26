import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { ReactionSummaryDto } from '@chat/contract/api/message.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type {
  ConnectionPoster,
  ConnectionRepository,
  MembershipRepository,
  ReactionRepository,
  ReactionRow,
} from './ports.js';

export interface AnnounceReactionInput {
  readonly conversationId: string;
  readonly messageId: string;
}

/**
 * Fan-out for a reaction change already committed by chat's `setReaction` /
 * `removeReaction` (release #7, T1). Same shape as `announceMessage`
 * (release #5, T7): this function's own `Result` reflects only a failure to
 * **read** who to tell or what the reactions now are, never a failure to
 * push a frame (D-110).
 *
 * ```
 * memberships.listMembers(conversationId)   ← chat's own table, cross-schema read
 * reactions.listForMessage(messageId)       ← chat's own table, cross-schema read
 *   → connections.listForUsers(memberIds)
 *   → post one ReactionFrame per connection, grouped and counted **per recipient**
 * ```
 *
 * **`ReactionFrame` carries the message's whole current summary, never a
 * delta** (`contract/api/socket.ts`) — a client that missed a frame cannot
 * reconstruct a count from deltas, and there is no frame-sequence protocol
 * here to tell it that it missed one. So this reads every reactor fresh from
 * `chat.reactions`, the same way `announceMessage` reads membership fresh
 * rather than trusting anything about what changed.
 *
 * **`mine` is computed once per recipient, not once for the whole fan-out.**
 * `ReactionSummaryDto.mine` means "did *this reader* react", and every
 * member gets their own connections and their own `mine` — the one thing
 * this fan-out does that `announceMessage`'s uniform `MessageDto` never had
 * to (a message has one author; a reaction summary has one "mine" per
 * viewer).
 */
export const announceReaction = async (
  ports: {
    memberships: MembershipRepository;
    connections: ConnectionRepository;
    reactions: ReactionRepository;
    poster: ConnectionPoster;
  },
  input: AnnounceReactionInput,
): Promise<Result<void, AppError>> => {
  const members = await ports.memberships.listMembers(input.conversationId);
  if (!members.ok) return members;

  const rows = await ports.reactions.listForMessage(input.messageId);
  if (!rows.ok) return rows;

  const memberIds = members.value.map((member) => member.userId);
  const connections = await ports.connections.listForUsers(memberIds);
  if (!connections.ok) return connections;

  await Promise.all(
    connections.value.map((connection) => {
      const frame: SocketFrame = {
        type: 'reaction',
        conversationId: input.conversationId,
        messageId: input.messageId,
        reactions: summarise(rows.value, connection.userId),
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
