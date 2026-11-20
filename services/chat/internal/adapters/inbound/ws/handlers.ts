import { appError, ErrorCode, type AppError } from '@ott/kernel';
import { statusForError } from '@ott/platform/http';
import { recordHeartbeat } from '@chat/application/record-heartbeat.js';
import { ChatRate } from '@chat/application/rate-rules.js';
import { relayCallSignal } from '@chat/application/relay-call-signal.js';
import { relayTyping } from '@chat/application/relay-typing.js';
import { trackConnectionClosed, trackConnectionOpened } from '@chat/application/track-presence.js';
import { CALL_LIMITS, isCallMedia, type CallSignalDto } from '@chat/contract/api/call.js';
import type { CallIntentFrame, ClientFrame } from '@chat/contract/api/socket.js';
import { isCallId } from '@chat/domain/call.js';
import type { ChatWsDeps, WsResponse } from './types.js';

const okResponse: WsResponse = { status: 200 };

// Status codes come from the same `AppError` → status map every HTTP route
// uses (`@ott/platform/http`'s `statusForError`), never a literal here — see
// the add-endpoint skill: "never build a status code by hand".
const errorResponse = (error: AppError): WsResponse => ({ status: statusForError(error.code) });

const missingTokenError = appError(ErrorCode.Unauthorised, 'missing token');

/**
 * `$connect` — verify the token, then register the connection.
 *
 * The token arrives as a **query string parameter**, not the `Authorization`
 * header every HTTP route reads: a browser `WebSocket` constructor cannot set
 * custom headers, so this is the one deliberate exception to "the token is in
 * the header" — see `entrypoints/ws/main.ts`, which is where it is read off
 * the query string and handed in here.
 *
 * A missing token, an expired one, or one with the wrong signature all reject
 * with 401 (via `verifyAccessToken`'s own `Unauthorised` error), and nothing
 * is registered — a connection that never passed the check must not exist in
 * the store.
 */
export async function connect(
  deps: ChatWsDeps,
  connectionId: string,
  token: string | undefined,
): Promise<WsResponse> {
  if (token === undefined || token.length === 0) return errorResponse(missingTokenError);

  const verified = await deps.verifyAccessToken(token);
  if (!verified.ok) return errorResponse(verified.error);

  const registered = await deps.connections.register(verified.value.userId, connectionId, deps.clock.now());
  if (!registered.ok) return errorResponse(registered.error);

  // FR-3.10, D-181 — the person's first connection tells their friends. Best-effort and
  // time-boxed: a slow database or bus must never hold the socket open.
  await withinDeadline(
    trackConnectionOpened(
      { connections: deps.connections, events: deps.events, clock: deps.clock },
      { userId: verified.value.userId, connectionId },
    ),
  );
  return okResponse;
}

/**
 * `$disconnect` — best-effort. API Gateway does not promise to deliver this
 * event, so it can fire twice, or never; `forget` is idempotent precisely so
 * this always answers 200 regardless, and its `Result` is not inspected.
 *
 * FR-3.10, D-181: the owner is read **before** the row goes (afterwards nothing says whose
 * it was), and only when there is a bus to tell. A second `$disconnect` for the same id finds
 * no owner and announces nothing, so a duplicate delivery is harmless.
 */
export async function disconnect(deps: ChatWsDeps, connectionId: string): Promise<WsResponse> {
  const owner =
    deps.events === undefined ? null : await deps.connections.ownerOf(connectionId).catch(() => null);
  await deps.connections.forget(connectionId);
  if (owner !== null && owner.ok && owner.value !== null) {
    await withinDeadline(
      trackConnectionClosed(
        { connections: deps.connections, events: deps.events, clock: deps.clock },
        { userId: owner.value, connectionId },
      ),
    );
  }
  return okResponse;
}

/**
 * How long a socket event waits for the presence announcement before giving up on it. The
 * announcement reads the database and publishes to the bus; on a cold database that can take
 * seconds, and presence is a nicety that must not delay `$connect`. An announcement that loses
 * the race is simply lost — the clients' 60-second pull covers it (D-182).
 */
const PRESENCE_DEADLINE_MS = 2500;

const withinDeadline = async (work: Promise<void>): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PRESENCE_DEADLINE_MS);
  });
  try {
    await Promise.race([work, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

/**
 * `$default` — everything the client sends *up* this socket.
 *
 * Three kinds arrive here, and the routing between them is the only thing this
 * function decides:
 *
 * - **`heartbeat`** (T5, FR-3.4, D-10) — presence. Content is irrelevant;
 *   arriving at all from a `$connect`-authenticated connection is the signal.
 * - **`typing`** (T6, FR-3.5, D-11) — relayed to the rest of the conversation
 *   **straight over the socket, never through the bus**. That constraint is
 *   why this lives here: message fan-out moved to `services/realtime` in
 *   R5 T7, and the only way into realtime is the bus.
 *
 * - **`call`** (FR-14.1, D-153) — a 1-1 call signal, relayed to the other
 *   person of a direct conversation after membership and block checks, also
 *   straight over the socket and never stored.
 *
 * `POST /messages` stays the only writer for messages themselves — nothing on
 * this route creates or changes one.
 *
 * **The connection's identity is the server's, never the frame's.** `userId`
 * comes from what `$connect` registered, so a client cannot type as someone
 * else — which is why `TypingIntentFrame` carries no `userId` at all.
 *
 * Best-effort throughout, like `disconnect`: an unparseable frame, a heartbeat
 * for a connection that just closed, or a typing frame in an environment with
 * no `memberships`/`poster` wired all answer 200 having done nothing. There is
 * no client-visible error channel on a WebSocket route, and a typing indicator
 * is the last thing in this system worth inventing one for.
 */
export async function defaultRoute(
  deps: ChatWsDeps,
  connectionId: string,
  body?: string,
): Promise<WsResponse> {
  const frame = parseClientFrame(body);

  // E06 (D-148): a per-connection guard, before anything is written. A refused
  // frame is dropped exactly like a malformed one — there is no client-visible
  // error channel on this route, and a client that floods it loses its typing
  // dots and heartbeats, which is the point. In-process counter, so it is per
  // container: cheap, and a miss costs one frame. A call frame has its own,
  // wider rule: one call's ICE candidates arrive in a burst that `wsFrame`
  // would cut off mid-negotiation (D-153).
  if (deps.frameGuard !== undefined) {
    const rule = frame?.type === 'call' ? ChatRate.callFrame : ChatRate.wsFrame;
    const allowed = await deps.frameGuard.take(rule, connectionId);
    if (!allowed.ok) return okResponse;
  }

  if (frame?.type === 'typing') {
    const { memberships, poster, connections, conversations } = deps;
    // BUG-012: `conversations` (and, for a direct one, `blocks`) is how typing tells a
    // direct conversation from a group — an environment without it relays nothing.
    if (memberships === undefined || poster === undefined || conversations === undefined) return okResponse;

    const owner = await connections.ownerOf(connectionId);
    if (!owner.ok || owner.value === null) return okResponse;

    await relayTyping(
      { memberships, connections, poster, conversations, blocks: deps.blocks },
      { conversationId: frame.conversationId, typistId: owner.value, connectionId },
    );
    return okResponse;
  }

  if (frame?.type === 'call') {
    // The kill switch (D-153): first, so a switched-off environment costs no read at all.
    if (deps.callsEnabled === false) return okResponse;
    const { conversations, memberships, poster, connections } = deps;
    if (conversations === undefined || memberships === undefined || poster === undefined) return okResponse;

    const owner = await connections.ownerOf(connectionId);
    if (!owner.ok || owner.value === null) return okResponse;

    await relayCallSignal(
      {
        conversations,
        memberships,
        blocks: deps.blocks,
        connections,
        poster,
        limiter: deps.frameGuard,
        routes: deps.callRoutes,
        answers: deps.callAnswers,
      },
      { senderId: owner.value, connectionId, frame },
    );
    return okResponse;
  }

  // Anything else — a `heartbeat`, or a frame this server does not recognise —
  // still counts as the client being alive on this connection. T5's rule, and
  // it costs one conditional write.
  await recordHeartbeat({ connections: deps.connections, clock: deps.clock }, { connectionId });
  return okResponse;
}

/**
 * Shape only, and never throwing: a client can send anything at all up a
 * socket, and a malformed frame must be indistinguishable from a quiet one.
 */
function parseClientFrame(body: string | undefined): ClientFrame | null {
  if (body === undefined || body.length === 0) return null;
  try {
    const raw: unknown = JSON.parse(body);
    if (typeof raw !== 'object' || raw === null) return null;
    const type = (raw as { type?: unknown }).type;
    if (type === 'heartbeat') return { type: 'heartbeat' };
    if (type === 'typing') {
      const conversationId = (raw as { conversationId?: unknown }).conversationId;
      if (typeof conversationId !== 'string' || conversationId.length === 0) return null;
      return { type: 'typing', conversationId };
    }
    if (type === 'call') return parseCallFrame(raw);
    return null;
  } catch {
    return null;
  }
}

/**
 * Shape and size of a call frame (D-153) — what the server will relay, and no
 * more. Strict on purpose: a relay that forwards whatever it is given is a way
 * to put arbitrary JSON on another person's screen. The SDP and candidate are
 * only length-checked, never parsed: they are the browsers' business.
 */
function parseCallFrame(raw: object): CallIntentFrame | null {
  const { conversationId, callId, signal } = raw as Record<string, unknown>;
  if (typeof conversationId !== 'string' || conversationId.length === 0 || !isCallId(callId)) return null;
  const parsed = parseCallSignal(signal);
  return parsed === null ? null : { type: 'call', conversationId, callId, signal: parsed };
}

function parseCallSignal(raw: unknown): CallSignalDto | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  switch (record['kind']) {
    case 'invite':
      return isCallMedia(record['media']) ? { kind: 'invite', media: record['media'] } : null;
    case 'ringing':
    case 'accept':
    case 'decline':
    case 'busy':
    case 'cancel':
    case 'hangup':
      return { kind: record['kind'] };
    case 'offer':
    case 'answer': {
      const sdp = record['sdp'];
      if (typeof sdp !== 'string' || sdp.length === 0 || sdp.length > CALL_LIMITS.sdpChars) return null;
      return { kind: record['kind'], sdp };
    }
    case 'ice': {
      const candidate = record['candidate'];
      if (typeof candidate !== 'object' || candidate === null) return null;
      const c = candidate as Record<string, unknown>;
      const text = c['candidate'];
      // An empty `candidate` string is the end-of-candidates marker, and is relayed as it is.
      if (typeof text !== 'string' || text.length > CALL_LIMITS.candidateChars) return null;
      const sdpMid = c['sdpMid'];
      const sdpMLineIndex = c['sdpMLineIndex'];
      const usernameFragment = c['usernameFragment'];
      if (sdpMid !== undefined && sdpMid !== null && typeof sdpMid !== 'string') return null;
      if (sdpMLineIndex !== undefined && sdpMLineIndex !== null && typeof sdpMLineIndex !== 'number')
        return null;
      if (
        usernameFragment !== undefined &&
        usernameFragment !== null &&
        typeof usernameFragment !== 'string'
      ) {
        return null;
      }
      return {
        kind: 'ice',
        candidate: {
          candidate: text,
          ...(sdpMid === undefined ? {} : { sdpMid }),
          ...(sdpMLineIndex === undefined ? {} : { sdpMLineIndex }),
          ...(usernameFragment === undefined ? {} : { usernameFragment }),
        },
      };
    }
    default:
      return null;
  }
}
