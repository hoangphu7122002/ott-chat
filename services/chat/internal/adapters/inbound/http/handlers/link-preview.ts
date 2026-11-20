import { appError, ErrorCode } from '@ott/kernel';
import { errorResponse, okResponse, type HttpRequest, type HttpResponse } from '@ott/platform/http';
import { getLinkPreview } from '@chat/application/get-link-preview.js';
import type { LinkPreviewResponse } from '@chat/contract/api/link-preview.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import { parseLinkPreviewBody } from '@chat/adapters/inbound/http/translate/request.js';
import { withCaller } from '@chat/adapters/inbound/http/handlers.js';

/**
 * `POST /link-preview` `{ url }` — the card for a URL (FR-5.16, D-178). Signed-in
 * callers only. Answers 200 `{ preview }`, where `preview` is `null` for every way a
 * page can fail to yield a card (so it cannot be used to probe the network), 400 for
 * a URL that is not an `http(s)` URL this feature will fetch, and 429 when the caller
 * is over their fetch limit.
 *
 * A POST, though it reads: the URL belongs in a body, not in a request line that is
 * logged by every hop, and the call is not safe to cache at the edge.
 */
export async function postLinkPreview(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  if (deps.linkFetcher === undefined || deps.linkCache === undefined) {
    return errorResponse(appError(ErrorCode.Internal, 'link preview is not configured in this environment'));
  }
  const { linkFetcher, linkCache } = deps;

  return withCaller(deps, request, async (caller) => {
    const parsed = parseLinkPreviewBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await getLinkPreview(
      { fetcher: linkFetcher, cache: linkCache, limiter: deps.limiter, clock: deps.clock },
      { callerId: caller.userId, url: parsed.value.url },
    );
    if (!result.ok) return errorResponse(result.error);
    const body: LinkPreviewResponse = { preview: result.value };
    return okResponse(body);
  });
}
