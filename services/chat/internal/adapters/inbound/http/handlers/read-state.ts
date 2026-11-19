import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { z } from 'zod';
import { markDelivered } from '@chat/application/mark-delivered.js';
import { markRead } from '@chat/application/mark-read.js';
import {
  authenticate,
  errorResponse,
  noContentResponse,
  parseWith,
  positionSchema,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

const readPositionBodySchema = z.object({ seq: positionSchema });

function requireParam(request: HttpRequest, name: string): Result<string, AppError> {
  const value = request.params[name];
  return value === undefined || value.length === 0
    ? err(appError(ErrorCode.Invalid, `missing ${name}`))
    : ok(value);
}

/**
 * Read position (FR-3.7, FR-9.2).
 *
 * `PUT /conversations/:id/read`, body `{ seq: number }` — the client's own
 * highest seen `seq`, already debounced. **One call, `markRead`**: the
 * repository lifts the delivery mark to at least `seq` in the same statement
 * (D-165), so `last_delivered_seq >= last_read_seq` holds without this handler
 * making a second call — and without announcing the same fact as two events.
 *
 * PUT because it is idempotent: replaying the same `seq`, or one lower than
 * the current mark, changes nothing and still answers `204`. Monotonic
 * enforcement itself lives in the repository, not here or in the use case —
 * this handler only translates the request and calls it.
 */
export async function putReadPosition(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);

  const { readState, memberships } = deps;
  if (readState === undefined) return notImplemented('release #7', 'read position');

  const conversationId = requireParam(request, 'id');
  if (!conversationId.ok) return errorResponse(conversationId.error);

  const parsed = parseWith(readPositionBodySchema, request.body);
  if (!parsed.ok) return errorResponse(parsed.error);

  const read = await markRead(
    {
      conversations: deps.conversations,
      memberships,
      readState,
      events: deps.events,
      blocks: deps.blocks,
      clock: deps.clock,
    },
    { conversationId: conversationId.value, callerId: caller.value.userId, seq: parsed.value.seq },
  );
  if (!read.ok) return errorResponse(read.error);

  return noContentResponse();
}

/**
 * Delivery position (FR-3.7, D-165).
 *
 * `PUT /conversations/:id/delivered`, body `{ seq: number }` — the highest
 * `seq` a device of the caller has **stored**, from a push or a sync, debounced
 * and batched by the client. A route of its own rather than a `kind` on `/read`:
 * a read is a statement about attention and also moves the unread badge; a
 * delivery is a statement about a device and is sent for conversations that are
 * not open. Two nouns, two rate rules (`chat.deliver`), two events.
 *
 * Idempotent like `/read`: replaying or lowering changes nothing, answers `204`.
 */
export async function putDeliveredPosition(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);

  const { readState, memberships } = deps;
  if (readState === undefined) return notImplemented('release #7', 'delivered position');

  const conversationId = requireParam(request, 'id');
  if (!conversationId.ok) return errorResponse(conversationId.error);

  const parsed = parseWith(readPositionBodySchema, request.body);
  if (!parsed.ok) return errorResponse(parsed.error);

  const delivered = await markDelivered(
    {
      conversations: deps.conversations,
      memberships,
      readState,
      events: deps.events,
      blocks: deps.blocks,
      clock: deps.clock,
      limiter: deps.limiter,
    },
    { conversationId: conversationId.value, callerId: caller.value.userId, seq: parsed.value.seq },
  );
  if (!delivered.ok) return errorResponse(delivered.error);

  return noContentResponse();
}
