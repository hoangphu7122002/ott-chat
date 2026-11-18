import { appError, ErrorCode, type AppError } from '@ott/kernel';
import { statusForError } from '@ott/platform/http';
import { recordHeartbeat } from '@chat/application/record-heartbeat.js';
import { ChatRate } from '@chat/application/rate-rules.js';
import { relayTyping } from '@chat/application/relay-typing.js';
import type { ClientFrame } from '@chat/contract/api/socket.js';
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
  return registered.ok ? okResponse : errorResponse(registered.error);
}

/**
 * `$disconnect` — best-effort. API Gateway does not promise to deliver this
 * event, so it can fire twice, or never; `forget` is idempotent precisely so
 * this always answers 200 regardless, and its `Result` is not inspected.
 */
export async function disconnect(deps: ChatWsDeps, connectionId: string): Promise<WsResponse> {
  await deps.connections.forget(connectionId);
  return okResponse;
}

/**
 * `$default` — everything the client sends *up* this socket.
 *
 * Two kinds arrive here, and the routing between them is the only thing this
 * function decides:
 *
 * - **`heartbeat`** (T5, FR-3.4, D-10) — presence. Content is irrelevant;
 *   arriving at all from a `$connect`-authenticated connection is the signal.
 * - **`typing`** (T6, FR-3.5, D-11) — relayed to the rest of the conversation
 *   **straight over the socket, never through the bus**. That constraint is
 *   why this lives here: message fan-out moved to `services/realtime` in
 *   R5 T7, and the only way into realtime is the bus.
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
  // E06 (D-148): a per-connection guard, before anything is parsed or written.
  // A refused frame is dropped exactly like a malformed one — there is no
  // client-visible error channel on this route, and a client that floods it
  // loses its typing dots and heartbeats, which is the point. In-process counter,
  // so it is per container: cheap, and a miss costs one frame.
  if (deps.frameGuard !== undefined) {
    const allowed = await deps.frameGuard.take(ChatRate.wsFrame, connectionId);
    if (!allowed.ok) return okResponse;
  }

  const frame = parseClientFrame(body);

  if (frame?.type === 'typing') {
    const { memberships, poster, connections } = deps;
    if (memberships === undefined || poster === undefined) return okResponse;

    const owner = await connections.ownerOf(connectionId);
    if (!owner.ok || owner.value === null) return okResponse;

    await relayTyping(
      { memberships, connections, poster },
      { conversationId: frame.conversationId, typistId: owner.value, connectionId },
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
    return null;
  } catch {
    return null;
  }
}
