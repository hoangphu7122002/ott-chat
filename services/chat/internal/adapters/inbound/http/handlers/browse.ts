import { appError, ErrorCode } from '@ott/kernel';
import { z } from 'zod';
import {
  errorResponse,
  okResponse,
  parseWith,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import {
  DEFAULT_BROWSE_LIMIT,
  listMedia,
  searchMessages,
  type BrowsePage,
} from '@chat/application/browse-conversation.js';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import type { MediaGalleryPageDto, MessageSearchPageDto } from '@chat/contract/api/conversation-browse.js';
import { requireParam, respondFrom, withCaller } from '@chat/adapters/inbound/http/handlers.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

const notConfiguredError = appError(ErrorCode.Internal, 'browse is not configured in this environment');

/**
 * Shape only. Which kinds exist, how long a query may be and how large a page
 * may get are the use case's and the domain's rules (D-123); the one bound
 * here is representability, as in the history and sync queries (W-14).
 */
const cursorShape = {
  before: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.coerce.number().int().default(DEFAULT_BROWSE_LIMIT),
};
const mediaQuerySchema = z.object({ kind: z.string(), ...cursorShape });
const searchQuerySchema = z.object({ q: z.string(), ...cursorShape });

/** Reactions are not joined here: a gallery tile or a search hit shows none, and jumping to the message reads history, which does. */
const toPageDto = (page: BrowsePage): MediaGalleryPageDto | MessageSearchPageDto => ({
  items: page.items.map((message) => toMessageDto(message)),
  nextBeforeSeq: page.nextBeforeSeq,
});

/** `GET /conversations/:id/media?kind=&before=&limit=` — the shared-media panel (D-123). */
export async function getConversationMedia(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.browse === undefined) return errorResponse(notConfiguredError);
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);
    const query = parseWith(mediaQuerySchema, request.query);
    if (!query.ok) return errorResponse(query.error);

    const result = await listMedia(
      { memberships: deps.memberships, browse: deps.browse },
      {
        conversationId: conversationId.value,
        callerId: caller.userId,
        kind: query.value.kind,
        beforeSeq: query.value.before ?? null,
        limit: query.value.limit,
      },
    );
    return respondFrom(result, (page) => okResponse(toPageDto(page)));
  });
}

/** `GET /conversations/:id/messages/search?q=&before=&limit=` — search in one conversation (D-123). */
export async function getMessageSearch(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.browse === undefined) return errorResponse(notConfiguredError);
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);
    const query = parseWith(searchQuerySchema, request.query);
    if (!query.ok) return errorResponse(query.error);

    const result = await searchMessages(
      { memberships: deps.memberships, browse: deps.browse, limiter: deps.limiter },
      {
        conversationId: conversationId.value,
        callerId: caller.userId,
        query: query.value.q,
        beforeSeq: query.value.before ?? null,
        limit: query.value.limit,
      },
    );
    return respondFrom(result, (page) => okResponse(toPageDto(page)));
  });
}
