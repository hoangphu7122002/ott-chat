import { appError, ErrorCode, type AppError } from '@ott/kernel';
import { statusForError } from '@ott/platform/http';
import { recordHeartbeat } from '@chat/application/record-heartbeat.js';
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
 * `$default` — release #7, T5: the client's 60-second presence heartbeat
 * (FR-3.4, D-10) arrives here. `POST /messages` stays the only writer for
 * messages themselves — a frame here still never creates or changes one —
 * but a heartbeat is not a message, and D-10 already decided it travels over
 * this existing branch rather than a new Lambda.
 *
 * The frame's content is never parsed: arriving at all, from an already
 * `$connect`-registered connection, is the whole signal. Best-effort, same
 * as `disconnect` — a heartbeat for a connection that just closed is not an
 * error, `recordHeartbeat`'s own idempotency covers it, and its `Result` is
 * not inspected here for the same reason `disconnect`'s is not.
 */
export async function defaultRoute(deps: ChatWsDeps, connectionId: string): Promise<WsResponse> {
  await recordHeartbeat({ connections: deps.connections, clock: deps.clock }, { connectionId });
  return okResponse;
}
