import { z } from 'zod';
import { invalid } from '@ott/kernel';
import {
  errorResponse,
  idSchema,
  noContentResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { getIceServers } from '@chat/application/get-ice-servers.js';
import { logCall } from '@chat/application/log-call.js';
import type { IceServersDto } from '@chat/contract/api/call.js';
import { CALL_MEDIA, CALL_OUTCOMES } from '@chat/contract/api/call.js';
import { withCaller } from '@chat/adapters/inbound/http/handlers.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

/**
 * 1-1 calls (FR-14, D-153): the two things a call needs over HTTP. Signalling
 * itself is the socket's (`adapters/inbound/ws`), and media is peer to peer.
 *
 * - `GET /calls/ice-servers` — STUN, plus TURN with a short-lived credential
 *   when the environment has one. Never an error for "no TURN configured".
 * - `POST /calls/log` — the caller's client writes the call log once, a
 *   `call_ended` system message. 204, also for a retry (idempotent on `callId`).
 *
 * Shape checks only; every rule is in the use case it calls.
 */

const logBodySchema = z.object({
  conversationId: idSchema,
  callId: z.string().min(1),
  media: z.enum(CALL_MEDIA),
  outcome: z.enum(CALL_OUTCOMES),
  durationSec: z.number(),
});

/** `GET /calls/ice-servers` — `IceServersDto`. */
export async function getCallIceServers(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const result = await getIceServers(
      { relay: deps.iceRelay, limiter: deps.limiter, warn: (message) => console.warn(message) },
      { userId: caller.userId },
    );
    if (!result.ok) return errorResponse(result.error);
    const dto: IceServersDto = result.value;
    // A credential is per caller and short-lived: never cached by anything between here and the tab.
    return { ...okResponse(dto), headers: { 'Cache-Control': 'no-store' } };
  });
}

/** `POST /calls/log` `{ conversationId, callId, media, outcome, durationSec }` — 204. */
export async function postCallLog(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const body = logBodySchema.safeParse(request.body);
    if (!body.success) return errorResponse(invalid('the request did not match the expected shape'));

    const result = await logCall(
      {
        transaction: deps.transaction,
        events: deps.events,
        outboxRelay: deps.outboxRelay,
        clock: deps.clock,
        blocks: deps.blocks,
        limiter: deps.limiter,
      },
      {
        conversationId: body.data.conversationId,
        callerId: caller.userId,
        callId: body.data.callId,
        media: body.data.media,
        outcome: body.data.outcome,
        durationSec: body.data.durationSec,
      },
    );
    return result.ok ? noContentResponse() : errorResponse(result.error);
  });
}
