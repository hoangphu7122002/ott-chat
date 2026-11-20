import { appError, ErrorCode } from '@ott/kernel';
import { errorResponse, okResponse, type HttpRequest, type HttpResponse } from '@ott/platform/http';
import { getMyFriendQr, resolveFriendQr, rotateMyFriendQr } from '@identity/application/friend-qr.js';
import { respondFrom, withCaller } from '@identity/adapters/inbound/http/handlers.js';
import { toUserProfileDto } from '@identity/adapters/inbound/http/translate/dto.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';

/**
 * D-175 (FR-1.17). Nothing in this file logs, and no error it builds carries the
 * token — the same rule as the repository's.
 */

const unavailable = () => errorResponse(appError(ErrorCode.NotFound, 'friend QR is not available here'));

/** `GET /me/qr` → `FriendQrDto`. */
export async function getMeQr(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.qr === undefined) return unavailable();
    const result = await getMyFriendQr({ qr: deps.qr, clock: deps.clock }, { userId: caller.userId });
    return respondFrom(result, (token) => okResponse({ token }));
  });
}

/** `POST /me/qr/rotate` → `FriendQrDto`, a new token; the previous one is dead. */
export async function postMeQrRotate(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.qr === undefined) return unavailable();
    const result = await rotateMyFriendQr(
      { qr: deps.qr, clock: deps.clock, limiter: deps.limiter },
      { userId: caller.userId },
    );
    return respondFrom(result, (token) => okResponse({ token }));
  });
}

/** `GET /users/by-qr/:token` → `UserProfileDto`; one 404 for every miss. */
export async function getUserByQr(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.qr === undefined) return unavailable();
    const result = await resolveFriendQr(
      {
        qr: deps.qr,
        profiles: deps.profiles,
        requests: deps.requests,
        blocks: deps.blocks,
        limiter: deps.limiter,
      },
      { callerId: caller.userId, token: request.params['token'] },
    );
    return respondFrom(result, (view) => okResponse(toUserProfileDto(view)));
  });
}
