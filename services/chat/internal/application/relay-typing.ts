import { err, forbidden, ok, type AppError, type Result } from '@ott/kernel';
import type { TypingFrame } from '@chat/contract/api/socket.js';
import { isDeleted } from '@chat/domain/membership.js';
import type { ConnectionPoster, ConnectionRepository, MembershipRepository } from './ports.js';

/** D-11: **max 1 event per 3 s**. Enforced here, not only in the browser. */
const MIN_INTERVAL_MS = 3_000;

/**
 * D-11: **disabled in groups of 10 or more**. At 40 words per minute in a
 * group of 20, a naive implementation is thousands of messages an hour for
 * something nobody reads — and this is the one signal in the system that can
 * inflate the API Gateway bill on its own.
 */
const MAX_GROUP_SIZE = 10;

export interface RelayTypingInput {
  readonly conversationId: string;
  readonly typistId: string;
  readonly connectionId: string;
}

/**
 * FR-3.5 — relay "someone is typing" to the rest of a conversation, release
 * #7, T6.
 *
 * **Straight over the socket, never through the bus** (D-11). An event bus
 * exists to make things durable, and a typing indicator that survives a
 * restart is a bug. That single constraint is why this lives in chat-ws at
 * all: message fan-out moved to `services/realtime` in R5 T7, and the only
 * way into realtime is the bus.
 *
 * **Never stored.** Nothing here writes a typing row. The only write is the
 * rate-limit mark on the caller's own connection item, which is not a record
 * of typing — it is the mechanism that stops the next one.
 *
 * The order of the checks is deliberate and is the cheap-first order: refuse a
 * non-member before reading the member list, take the rate limit before
 * reading connections, and only then spend a query and N posts.
 */
export const relayTyping = async (
  ports: {
    memberships: MembershipRepository;
    connections: ConnectionRepository;
    poster: ConnectionPoster;
  },
  input: RelayTypingInput,
): Promise<Result<void, AppError>> => {
  const typist = await ports.memberships.find(input.conversationId, input.typistId);
  if (!typist.ok) return typist;
  if (typist.value === null || isDeleted(typist.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  // D-11's rate limit, before any read that costs anything. A caller inside
  // the window is not an error — it is the limit working — so this returns
  // ok, having sent nothing.
  const allowed = await ports.connections.tryRecordTyping(input.connectionId, new Date(), MIN_INTERVAL_MS);
  if (!allowed.ok) return allowed;
  if (!allowed.value) return ok(undefined);

  const members = await ports.memberships.listMembers(input.conversationId);
  if (!members.ok) return members;

  // D-11's group cap. Counted over live memberships, which is what
  // `listMembers` returns — a group that ten people have *ever* been in is
  // not a group of ten.
  if (members.value.length >= MAX_GROUP_SIZE) return ok(undefined);

  const others = members.value.map((m) => m.userId).filter((id) => id !== input.typistId);
  if (others.length === 0) return ok(undefined);

  const connectionIds = await ports.connections.listConnectionIdsFor(others);
  if (!connectionIds.ok) return connectionIds;

  const frame: TypingFrame = {
    type: 'typing',
    conversationId: input.conversationId,
    // From the authenticated connection, never from the frame the client
    // sent: `TypingIntentFrame` deliberately carries no `userId`, so there is
    // nothing here to take on trust.
    userId: input.typistId,
  };

  // Best-effort, exactly as message fan-out is (D-110): a closed socket
  // answers 410 and that is normal. Nothing here may fail because a
  // connection was not there — and a typing frame is the *least* important
  // thing in the system to retry.
  await Promise.all(connectionIds.value.map((id) => ports.poster.post(id, frame).catch(() => undefined)));

  return ok(undefined);
};
