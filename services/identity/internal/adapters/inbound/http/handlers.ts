import { appError, ErrorCode, type AppError, type Result } from '@ott/kernel';
import { getProfile } from '@identity/application/get-profile.js';
import { listContacts } from '@identity/application/list-contacts.js';
import { removeFriend } from '@identity/application/remove-friend.js';
import { sendFriendRequest } from '@identity/application/send-friend-request.js';
import { searchUsers } from '@identity/application/search-users.js';
import { updateProfile } from '@identity/application/update-profile.js';
import { avatarUrlFromBody } from './handlers/avatar.js';
import { coverUrlFromBody } from './handlers/cover.js';
import {
  authenticate,
  errorResponse,
  noContentResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
  type VerifiedCaller,
} from '@ott/platform/http';
import type { IdentityDeps } from './types.js';
import { toContactDto, toProfileDto } from './translate/dto.js';
import { parseAddContactBody, parseSearchQuery, parseUpdateMeBody } from './translate/request.js';

/**
 * Every route starts the same way: verify the caller, or answer 401. DRY-ing
 * this out is what keeps each handler below to "translate, call, respond".
 */
export async function withCaller(
  deps: IdentityDeps,
  request: HttpRequest,
  run: (caller: VerifiedCaller) => Promise<HttpResponse>,
): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);
  return run(caller.value);
}

export function respondFrom<T>(result: Result<T, AppError>, onOk: (value: T) => HttpResponse): HttpResponse {
  return result.ok ? onOk(result.value) : errorResponse(result.error);
}

export async function getMe(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const result = await getProfile({ profiles: deps.profiles }, { id: caller.userId });
    return respondFrom(result, (profile) => okResponse(toProfileDto(profile)));
  });
}

export async function patchMe(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const parsed = parseUpdateMeBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    // D-122: an uploaded key is checked and turned into its public URL first,
    // so `updateProfile` below still validates both fields before writing either.
    const avatarUrl = await avatarUrlFromBody(deps, caller.userId, parsed.value);
    if (!avatarUrl.ok) return errorResponse(avatarUrl.error);
    // D-167: the cover the same way, before anything is written.
    const coverUrl = await coverUrlFromBody(deps, caller.userId, parsed.value);
    if (!coverUrl.ok) return errorResponse(coverUrl.error);

    // A "/me" route has no way to name another user's id — the caller is
    // always the target. `updateProfile`'s FORBIDDEN branch exists for a
    // future endpoint that can name a different target; here it is
    // structurally unreachable, which is the point.
    const result = await updateProfile(
      { profiles: deps.profiles },
      {
        callerId: caller.userId,
        targetId: caller.userId,
        ...(parsed.value.displayName !== undefined && { displayName: parsed.value.displayName }),
        ...(avatarUrl.value !== undefined && { avatarUrl: avatarUrl.value }),
        ...(coverUrl.value !== undefined && { coverUrl: coverUrl.value }),
        ...(parsed.value.showReadReceipts !== undefined && {
          showReadReceipts: parsed.value.showReadReceipts,
        }),
        ...(parsed.value.showLastSeen !== undefined && { showLastSeen: parsed.value.showLastSeen }),
      },
    );
    return respondFrom(result, noContentResponse);
  });
}

export async function getUsers(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const parsed = parseSearchQuery(request.query);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await searchUsers(
      { profiles: deps.profiles, limiter: deps.limiter },
      { callerId: caller.userId, query: parsed.value.q, limit: parsed.value.limit },
    );
    return respondFrom(result, (users) => okResponse(users));
  });
}

/** `GET /contacts` — FR-1.6 under D-120: the caller's friends. Same `ContactDto[]` as before. */
export async function getContacts(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const result = await listContacts(
      { requests: deps.requests, profiles: deps.profiles },
      { ownerId: caller.userId },
    );
    return respondFrom(result, (contacts) => okResponse(contacts.map(toContactDto)));
  });
}

/**
 * `POST /contacts` — kept for the client that still calls it. Since D-120 it
 * **sends a friend request**: the person becomes a contact once they accept.
 * Same 201 `{ contactId }` as before.
 */
export async function postContacts(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const parsed = parseAddContactBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await sendFriendRequest(
      {
        requests: deps.requests,
        blocks: deps.blocks,
        profiles: deps.profiles,
        limiter: deps.limiter,
        clock: deps.clock,
      },
      { fromUserId: caller.userId, toUserId: parsed.value.contactId },
    );
    return respondFrom(result, () => okResponse({ contactId: parsed.value.contactId }, 201));
  });
}

/** `DELETE /contacts/:id` — unfriend, and withdraw the caller's own pending request (D-120). */
export async function deleteContact(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const contactId = request.params['id'];
    if (contactId === undefined || contactId.length === 0) {
      return errorResponse(appError(ErrorCode.Invalid, 'missing contact id'));
    }

    const result = await removeFriend(
      { requests: deps.requests, clock: deps.clock },
      { callerId: caller.userId, userId: contactId, cancelOutgoing: true },
    );
    return respondFrom(result, noContentResponse);
  });
}
