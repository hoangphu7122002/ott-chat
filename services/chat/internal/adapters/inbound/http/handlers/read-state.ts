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
 * Delivery and read position (FR-3.7, FR-9.2).
 *
 * `PUT /conversations/:id/read`, body `{ seq: number }` — the client's own
 * highest seen `seq`, already debounced. **This handler moves both marks**:
 * `markDelivered(seq)` then `markRead(seq)`, in that order. Read implies
 * delivered — a message cannot be "read" without first being "delivered" —
 * so this keeps `last_delivered_seq >= last_read_seq` true for a caller who
 * only ever calls this one route, without asking the client to make two
 * calls or to reason about which mark a given `seq` belongs to. Each is an
 * independent `greatest()` update (`read-state-repository.ts`); neither
 * reads the other.
 *
 * PUT because it is idempotent: replaying the same `seq`, or one lower than
 * the current mark, changes nothing and still answers `204`. Monotonic
 * enforcement itself lives in the repository, not here or in the two use
 * cases — this handler only translates the request and calls them.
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

  const delivered = await markDelivered(
    { memberships, readState },
    { conversationId: conversationId.value, callerId: caller.value.userId, seq: parsed.value.seq },
  );
  if (!delivered.ok) return errorResponse(delivered.error);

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
