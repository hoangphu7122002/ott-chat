import { appError, ErrorCode } from '@ott/kernel';
import { errorResponse, okResponse, type HttpRequest, type HttpResponse } from '@ott/platform/http';
import { readPresence } from '@chat/application/read-presence.js';
import type { PresenceDto } from '@chat/contract/api/presence';
import { requireParam, withCaller } from '@chat/adapters/inbound/http/handlers.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

const notConfiguredError = appError(ErrorCode.Internal, 'presence is not configured in this environment');

/**
 * `GET /users/:userId/presence` — presence by pull (FR-3.4, D-10), release
 * #7, T5.
 *
 * Not conversation-scoped: presence is a fact about a user, not a membership,
 * and FR-3.4 does not ask for contact-scoped visibility — any signed-in
 * caller may ask about any `userId`. `withCaller` still guards the route
 * (must be signed in at all), same as every other handler in this service.
 *
 * `deps.connections` is optional the same way `deps.media` is (release #6):
 * an environment with no DynamoDB client wired answers 500 rather than
 * crashing at module load, naming this route specifically rather than a
 * blanket "not implemented" — the *route* is real, the environment just
 * has not been given what it needs.
 */
export async function getPresence(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async () => {
    const userId = requireParam(request, 'userId');
    if (!userId.ok) return errorResponse(userId.error);

    if (deps.connections === undefined) return errorResponse(notConfiguredError);

    const result = await readPresence(
      { connections: deps.connections, clock: deps.clock },
      { userId: userId.value },
    );
    if (!result.ok) return errorResponse(result.error);

    const dto: PresenceDto = result.value;
    return okResponse(dto);
  });
}
