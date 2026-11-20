import { appError, ErrorCode } from '@ott/kernel';
import { z } from 'zod';
import {
  errorResponse,
  okResponse,
  parseWith,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { DEFAULT_SYNC_LIMIT, syncSince } from '@chat/application/sync-since.js';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import type { SyncPageDto } from '@chat/contract/api/sync.js';
import { withCaller } from '@chat/adapters/inbound/http/handlers.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

const notConfiguredError = appError(ErrorCode.Internal, 'sync is not configured in this environment');

/**
 * Shape only; the ranges are the use case's rule. The one bound here is
 * representability: past 2^53 a number is not the integer the caller wrote,
 * and past 2^63 the `bigint` comparison fails as a 500 (W-14).
 */
const syncQuerySchema = z.object({
  since: z.coerce.number().max(Number.MAX_SAFE_INTEGER),
  limit: z.coerce.number().default(DEFAULT_SYNC_LIMIT),
});

/**
 * `GET /sync?since=<seq>&limit=<n>` — delta sync (FR-9.3, D-19). Signed-in
 * callers only; what they get back is bounded by their own memberships.
 */
export async function getSync(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.sync === undefined) return errorResponse(notConfiguredError);

    const query = parseWith(syncQuerySchema, request.query);
    if (!query.ok) return errorResponse(query.error);

    const result = await syncSince(
      {
        sync: deps.sync,
        ...(deps.reactions === undefined ? {} : { reactions: deps.reactions }),
        ...(deps.polls === undefined ? {} : { polls: deps.polls }),
      },
      { userId: caller.userId, since: query.value.since, limit: query.value.limit },
    );
    if (!result.ok) return errorResponse(result.error);

    const dto: SyncPageDto = {
      items: result.value.items.map((message) =>
        toMessageDto(message, result.value.reactions.get(message.id), result.value.polls.get(message.id)),
      ),
      nextSince: result.value.nextSince,
      hasMore: result.value.hasMore,
    };
    return okResponse(dto);
  });
}
