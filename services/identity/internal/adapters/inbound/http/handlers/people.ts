import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import {
  errorResponse,
  noContentResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { blockUser } from '@identity/application/block-user.js';
import { getUserProfile } from '@identity/application/get-user-profile.js';
import { listBlocks } from '@identity/application/list-blocks.js';
import { listFriendRequests } from '@identity/application/list-friend-requests.js';
import type { FriendRequestResponse } from '@identity/application/ports.js';
import { removeFriend } from '@identity/application/remove-friend.js';
import { respondToFriendRequest } from '@identity/application/respond-to-friend-request.js';
import { sendFriendRequest } from '@identity/application/send-friend-request.js';
import { suggestPeople } from '@identity/application/suggest-people.js';
import { unblockUser } from '@identity/application/unblock-user.js';
import { respondFrom, withCaller } from '@identity/adapters/inbound/http/handlers.js';
import {
  toBlockedUserDto,
  toListedFriendRequestDto,
  toPersonSuggestionDto,
  toUserProfileDto,
} from '@identity/adapters/inbound/http/translate/dto.js';
import {
  parseFriendRequestsQuery,
  parseSendFriendRequestBody,
  parseSuggestionsQuery,
} from '@identity/adapters/inbound/http/translate/request.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';

/**
 * Other people — profiles, friend requests, blocks (D-120, release #11 B2).
 * Its own file so the rest of release #11 (B4's avatar routes) does not edit
 * the same lines.
 */

const param = (request: HttpRequest, name: string): Result<string, AppError> => {
  const value = request.params[name];
  return value === undefined || value.length === 0
    ? err(appError(ErrorCode.Invalid, `missing ${name}`))
    : ok(value);
};

/** `GET /users/:id` → `UserProfileDto`. Never the email (FR-1.5). */
export async function getUser(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const id = param(request, 'id');
    if (!id.ok) return errorResponse(id.error);
    const result = await getUserProfile(
      { profiles: deps.profiles, requests: deps.requests, blocks: deps.blocks },
      { callerId: caller.userId, userId: id.value },
    );
    return respondFrom(result, (view) => okResponse(toUserProfileDto(view)));
  });
}

/** `POST /friend-requests { userId }` → 201 `FriendRequestDto`. Idempotent per pair. */
export async function postFriendRequest(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const parsed = parseSendFriendRequestBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);
    const result = await sendFriendRequest(
      {
        requests: deps.requests,
        blocks: deps.blocks,
        profiles: deps.profiles,
        limiter: deps.limiter,
        clock: deps.clock,
      },
      { fromUserId: caller.userId, toUserId: parsed.value.userId },
    );
    return respondFrom(result, (listed) => okResponse(toListedFriendRequestDto(listed), 201));
  });
}

/** `GET /friend-requests?direction=incoming|outgoing` — pending only. */
export async function getFriendRequests(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const parsed = parseFriendRequestsQuery(request.query);
    if (!parsed.ok) return errorResponse(parsed.error);
    const result = await listFriendRequests(
      { requests: deps.requests, profiles: deps.profiles },
      { userId: caller.userId, direction: parsed.value.direction },
    );
    return respondFrom(result, (listed) => okResponse(listed.map(toListedFriendRequestDto)));
  });
}

const answer =
  (response: FriendRequestResponse) =>
  async (deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> =>
    withCaller(deps, request, async (caller) => {
      const id = param(request, 'id');
      if (!id.ok) return errorResponse(id.error);
      const result = await respondToFriendRequest(
        { requests: deps.requests, profiles: deps.profiles, clock: deps.clock },
        { callerId: caller.userId, requestId: id.value, response },
      );
      return respondFrom(result, (listed) => okResponse(toListedFriendRequestDto(listed)));
    });

/** `POST /friend-requests/:id/accept` — the recipient only. */
export const postAcceptFriendRequest = answer('accepted');
/** `POST /friend-requests/:id/decline` — the recipient only. */
export const postDeclineFriendRequest = answer('declined');
/** `POST /friend-requests/:id/cancel` — the sender only. */
export const postCancelFriendRequest = answer('cancelled');

/** `DELETE /friends/:userId` — unfriend. 204, idempotent. */
export async function deleteFriend(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const userId = param(request, 'userId');
    if (!userId.ok) return errorResponse(userId.error);
    const result = await removeFriend(
      { requests: deps.requests, clock: deps.clock },
      { callerId: caller.userId, userId: userId.value },
    );
    return respondFrom(result, noContentResponse);
  });
}

/** `PUT /blocks/:userId` — 204, idempotent. Ends the friendship and any pending request. */
export async function putBlock(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const userId = param(request, 'userId');
    if (!userId.ok) return errorResponse(userId.error);
    const result = await blockUser(
      { blocks: deps.blocks, requests: deps.requests, profiles: deps.profiles, clock: deps.clock },
      { blockerId: caller.userId, blockedId: userId.value },
    );
    return respondFrom(result, noContentResponse);
  });
}

/** `DELETE /blocks/:userId` — 204, idempotent. */
export async function deleteBlock(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const userId = param(request, 'userId');
    if (!userId.ok) return errorResponse(userId.error);
    const result = await unblockUser(
      { blocks: deps.blocks, clock: deps.clock },
      { blockerId: caller.userId, blockedId: userId.value },
    );
    return respondFrom(result, noContentResponse);
  });
}

/** `GET /people/suggestions?limit=` → `PersonSuggestionDto[]` — people you may know (D-160, FR-1.15). */
export async function getPeopleSuggestions(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const parsed = parseSuggestionsQuery(request.query);
    if (!parsed.ok) return errorResponse(parsed.error);
    const result = await suggestPeople(
      { requests: deps.requests, profiles: deps.profiles, limiter: deps.limiter },
      { callerId: caller.userId, limit: parsed.value.limit },
    );
    return respondFrom(result, (suggested) => okResponse(suggested.map(toPersonSuggestionDto)));
  });
}

/** `GET /blocks` → `BlockedUserDto[]`, newest first. */
export async function getBlocks(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const result = await listBlocks(
      { blocks: deps.blocks, profiles: deps.profiles },
      { blockerId: caller.userId },
    );
    return respondFrom(result, (listed) => okResponse(listed.map(toBlockedUserDto)));
  });
}
