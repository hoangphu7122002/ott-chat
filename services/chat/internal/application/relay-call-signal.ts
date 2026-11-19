import {
  err,
  forbidden,
  invalid,
  notFound,
  ok,
  type AppError,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import type { CallFrame, CallIntentFrame } from '@chat/contract/api/socket.js';
import type { CallSignalDto, CallUnavailableReason } from '@chat/contract/api/call.js';
import { isDeleted as isConversationDeleted } from '@chat/domain/conversation.js';
import { peerInDirectKey } from '@chat/domain/direct-key.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { ChatRate, takeRate } from './rate-rules.js';
import type {
  BlockChecker,
  CallAnswerClaims,
  CallRouteCache,
  ConnectionPoster,
  ConnectionRepository,
  ConversationRepository,
  MembershipRepository,
} from './ports.js';

export interface RelayCallSignalPorts {
  readonly conversations: ConversationRepository;
  readonly memberships: MembershipRepository;
  /** Absent **fails closed** for an `invite`, as `refuseAcrossBlock` does (D-120). */
  readonly blocks?: BlockChecker | undefined;
  readonly connections: ConnectionRepository;
  readonly poster: ConnectionPoster;
  /** D-148 — the in-process limiter that also guards frames; absent means no invite limit. */
  readonly limiter?: RateLimiter | undefined;
  readonly routes?: CallRouteCache | undefined;
  /** BUG-008 — first answer wins. Absent means every answer is relayed, as before. */
  readonly answers?: CallAnswerClaims | undefined;
}

export interface RelayCallSignalInput {
  /** From the authenticated connection, never from the frame (`ownerOf`). */
  readonly senderId: string;
  /** The connection the frame arrived on — where an `unavailable` answer goes. */
  readonly connectionId: string;
  readonly frame: CallIntentFrame;
}

/**
 * FR-14.1, D-153 — relay one call signal to the other person of a direct
 * conversation, **straight over the socket** (D-11's reasoning: a signal is
 * only meaningful while both people hold a socket, so it never touches the bus).
 *
 * **Never stored.** An SDP and a candidate are read, forwarded and forgotten;
 * the only durable trace of a call is the call log (`log-call.ts`), written by
 * the caller's client when it ends.
 *
 * The rules, cheapest first:
 * 1. `unavailable` is the server's word, never a client's: dropped.
 * 2. The conversation must be **direct** and the sender one of its pair — the
 *    peer comes from the key, not from the frame, so a client cannot aim a
 *    signal at anyone but the person it is already talking to.
 * 3. **Both** must be live members (a person who left is not rung).
 * 4. An `invite` is rate-limited (D-148). **Blocks are checked (D-120) whenever the
 *    route is not already cached — for every kind, not only `invite`**: a blocked
 *    pair cannot ring, and a blocked person cannot push an offer or a candidate
 *    through a cold container either. A blocked `invite` tells the sender
 *    `unavailable`, as a blocked message is told BLOCKED; any other blocked
 *    signal is dropped. Signals of a call already in progress reuse the cached
 *    route (see `CallRouteCache`), so a block takes effect on the next call or
 *    within ten seconds, not mid-sentence.
 * 5. An `invite` to someone with no open socket answers `unavailable: offline`
 *    at once — v1 has no push for a closed app (E20), so ringing for 45 s
 *    would only make the caller wait.
 *
 * `accept` and `decline` are also sent to the answerer's **other** sockets, so a
 * second tab stops ringing: first answer wins. **Only the first answer is relayed at all**
 * (BUG-008): it claims the call (`CallAnswerClaims`), and a second `accept` or `decline` —
 * from another device of the callee, perhaps before the first one's echo reached it — is
 * answered with `answered` to that connection alone and goes no further, so the caller sees
 * exactly one answer and the losing device is told so instead of failing to connect.
 */
export const relayCallSignal = async (
  ports: RelayCallSignalPorts,
  input: RelayCallSignalInput,
): Promise<Result<void, AppError>> => {
  const { frame, senderId } = input;
  const { signal, conversationId } = frame;

  // Both are the server's word, never a client's.
  if (signal.kind === 'unavailable' || signal.kind === 'answered') return ok(undefined);

  const isInvite = signal.kind === 'invite';
  const cached = isInvite ? undefined : ports.routes?.get(conversationId, senderId);
  let peerId = cached;

  if (peerId === undefined) {
    const resolved = await resolvePeer(ports, conversationId, senderId);
    if (!resolved.ok) return resolved;
    peerId = resolved.value;
  }

  if (isInvite) {
    const allowed = await takeRate(ports.limiter, ChatRate.callInvite, senderId);
    if (!allowed.ok) return replyUnavailable(ports, input, peerId, 'rate_limited');
  }

  // **Every kind that is not answered from the route cache is checked against blocks**, not
  // only `invite`: a blocked person whose cache entry is gone (a cold container, 10 s elapsed,
  // a first frame sent to a different container) must not be able to push an offer, a
  // candidate or a hang-up to the other person's sockets. Absent `blocks` fails closed.
  if (cached === undefined) {
    if (ports.blocks === undefined) return err(invalid('block check is not configured in this environment'));
    const blocked = await ports.blocks.blockedBetween(senderId, peerId);
    if (!blocked.ok) return blocked;
    if (blocked.value) {
      // The caller of an `invite` is told; any other signal from a blocked person is dropped.
      return isInvite ? replyUnavailable(ports, input, peerId, 'blocked') : ok(undefined);
    }
    ports.routes?.set(conversationId, senderId, peerId);
  }

  const peerConnections = await ports.connections.listConnectionIdsFor([peerId]);
  if (!peerConnections.ok) return peerConnections;
  if (peerConnections.value.length === 0) {
    return isInvite ? replyUnavailable(ports, input, peerId, 'offline') : ok(undefined);
  }

  const isAnswer = signal.kind === 'accept' || signal.kind === 'decline';
  if (isAnswer && ports.answers !== undefined) {
    const claim = await ports.answers.claim(conversationId, frame.callId, input.connectionId);
    if (!claim.ok) return claim;
    if (claim.value === 'lost') return replyAnswered(ports, input, senderId);
  }

  const out: CallFrame = {
    type: 'call',
    conversationId,
    callId: frame.callId,
    // The authenticated sender, never a field of the frame that was sent.
    fromUserId: senderId,
    signal,
  };

  const targets = [...peerConnections.value];
  if (isAnswer) {
    const own = await ports.connections.listConnectionIdsFor([senderId]);
    if (own.ok) targets.push(...own.value.filter((id) => id !== input.connectionId));
  }

  // Best-effort, as typing is (D-110): a closed socket answers 410 and that is normal.
  await Promise.all(targets.map((id) => ports.poster.post(id, out).catch(() => undefined)));
  return ok(undefined);
};

/** Steps 2 and 3: the other person of the pair, if both are live members of a live direct conversation. */
const resolvePeer = async (
  ports: RelayCallSignalPorts,
  conversationId: string,
  senderId: string,
): Promise<Result<string, AppError>> => {
  const conversation = await ports.conversations.findById(conversationId);
  if (!conversation.ok) return conversation;
  if (isConversationDeleted(conversation.value)) return err(notFound('conversation'));
  if (conversation.value.directKey === null) return err(invalid('calls are between two people'));

  const peerId = peerInDirectKey(conversation.value.directKey, senderId);
  if (peerId === null) return err(forbidden('not a member of this conversation'));

  for (const userId of [senderId, peerId]) {
    const member = await ports.memberships.find(conversationId, userId);
    if (!member.ok) return member;
    if (member.value === null || isMembershipDeleted(member.value)) {
      return err(forbidden('not a member of this conversation'));
    }
  }
  return ok(peerId);
};

const replyUnavailable = async (
  ports: RelayCallSignalPorts,
  input: RelayCallSignalInput,
  peerId: string,
  reason: CallUnavailableReason,
): Promise<Result<void, AppError>> => {
  const signal: CallSignalDto = { kind: 'unavailable', reason };
  const frame: CallFrame = {
    type: 'call',
    conversationId: input.frame.conversationId,
    callId: input.frame.callId,
    fromUserId: peerId,
    signal,
  };
  await ports.poster.post(input.connectionId, frame).catch(() => undefined);
  return ok(undefined);
};

/** BUG-008 — tells the connection whose answer lost that the call is already answered; nobody else hears of it. */
const replyAnswered = async (
  ports: RelayCallSignalPorts,
  input: RelayCallSignalInput,
  senderId: string,
): Promise<Result<void, AppError>> => {
  const frame: CallFrame = {
    type: 'call',
    conversationId: input.frame.conversationId,
    callId: input.frame.callId,
    // The answerer themselves: the answer that won came from one of their own devices.
    fromUserId: senderId,
    signal: { kind: 'answered' },
  };
  await ports.poster.post(input.connectionId, frame).catch(() => undefined);
  return ok(undefined);
};

/**
 * A `Map`-backed `CallAnswerClaims` for the dev server and tests: one process, so a `Map` is
 * atomic. Not for a deployed function, where two containers would each have their own.
 */
export const createMemoryCallAnswerClaims = (): CallAnswerClaims => {
  const winners = new Map<string, string>();
  return {
    async claim(conversationId, callId, connectionId) {
      const key = `${conversationId}|${callId}`;
      const winner = winners.get(key);
      if (winner === undefined) winners.set(key, connectionId);
      return ok(winner === undefined || winner === connectionId ? 'won' : 'lost');
    },
  };
};

/**
 * How long a checked call route is reused (D-165; was 60 s). The cache is per
 * container and a `BlockChanged` is applied by another function (the SQS
 * consumer), so there is no way to drop an entry from here when a block lands:
 * the time-to-live is the only bound a warm container honours. Ten seconds
 * still covers the burst of ICE candidates that follows an `invite` (the reason
 * the cache exists, D-145), and cuts the worst-case lag of a block or a leave
 * mid-call from a minute to ten seconds.
 */
export const CALL_ROUTE_TTL_MS = 10_000;

/** A `Map`-backed `CallRouteCache` with a time-to-live, for a container's lifetime (see the port). */
export const createCallRouteCache = (
  now: () => number,
  ttlMs = CALL_ROUTE_TTL_MS,
  maxEntries = 500,
): CallRouteCache => {
  const entries = new Map<string, { peerId: string; expiresAt: number }>();
  const key = (conversationId: string, senderId: string): string => `${conversationId}|${senderId}`;
  return {
    get(conversationId, senderId) {
      const entry = entries.get(key(conversationId, senderId));
      if (entry === undefined) return undefined;
      if (entry.expiresAt <= now()) {
        entries.delete(key(conversationId, senderId));
        return undefined;
      }
      return entry.peerId;
    },
    set(conversationId, senderId, peerId) {
      if (entries.size >= maxEntries) entries.clear(); // a container sees few calls; clearing beats an LRU
      entries.set(key(conversationId, senderId), { peerId, expiresAt: now() + ttlMs });
    },
  };
};
