import { appError, ErrorCode } from '@ott/kernel';
import { errorResponse, okResponse, type HttpRequest, type HttpResponse } from '@ott/platform/http';
import { readFriendsOnline } from '@chat/application/read-friends-online.js';
import { readPresence } from '@chat/application/read-presence.js';
import type { FriendsOnlineDto, PresenceDto } from '@chat/contract/api/presence';
import { requireParam, withCaller } from '@chat/adapters/inbound/http/handlers.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

const notConfiguredError = appError(ErrorCode.Internal, 'presence is not configured in this environment');

/**
 * `GET /presence/:userId` — presence by pull (FR-3.4, D-10), release
 * #7, T5.
 *
 * Not conversation-scoped: presence is a fact about a user, not a membership,
 * and FR-3.4 does not ask for contact-scoped visibility — any signed-in
 * caller may ask about any `userId`, **except across a block** (BUG-012,
 * D-120): then the answer is `online: false`, both ways. `withCaller` still guards the route
 * (must be signed in at all), same as every other handler in this service.
 *
 * `deps.connections` is optional the same way `deps.media` is (release #6):
 * an environment with no DynamoDB client wired answers 500 rather than
 * crashing at module load, naming this route specifically rather than a
 * blanket "not implemented" — the *route* is real, the environment just
 * has not been given what it needs.
 */
/**
 * `GET /presence/friends` — which of the caller's own friends are online (FR-3.10, D-181).
 *
 * The caller is the only input: the handler takes its id from the verified token and has no
 * parameter that names anyone else, so there is no way to ask about a stranger's friends or
 * about a stranger. Wired through `deps.friendsOnline`, one per container so its caches live
 * (D-182); absent answers 500 naming the route, like `getPresence` does.
 */
export async function getFriendsOnline(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.friendsOnline === undefined) return errorResponse(notConfiguredError);

    const result = await readFriendsOnline(
      { source: deps.friendsOnline, limiter: deps.limiter },
      { callerId: caller.userId },
    );
    if (!result.ok) return errorResponse(result.error);

    const dto: FriendsOnlineDto = { online: result.value };
    return okResponse(dto);
  });
}

export async function getPresence(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const userId = requireParam(request, 'userId');
    if (!userId.ok) return errorResponse(userId.error);

    if (deps.connections === undefined) return errorResponse(notConfiguredError);

    const result = await readPresence(
      {
        connections: deps.connections,
        clock: deps.clock,
        blocks: deps.blocks,
        privacy: deps.presencePrivacy,
      },
      { userId: userId.value, callerId: caller.userId },
    );
    if (!result.ok) return errorResponse(result.error);

    const dto: PresenceDto = result.value;
    return okResponse(dto);
  });
}
