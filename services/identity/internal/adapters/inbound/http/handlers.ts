import { appError, ErrorCode, type AppError, type Result } from '@ott/kernel';
import { addContact } from '@identity/application/add-contact.js';
import { getProfile } from '@identity/application/get-profile.js';
import { listContacts } from '@identity/application/list-contacts.js';
import { removeContact } from '@identity/application/remove-contact.js';
import { searchUsers } from '@identity/application/search-users.js';
import { updateProfile } from '@identity/application/update-profile.js';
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
async function withCaller(
  deps: IdentityDeps,
  request: HttpRequest,
  run: (caller: VerifiedCaller) => Promise<HttpResponse>,
): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);
  return run(caller.value);
}

function respondFrom<T>(result: Result<T, AppError>, onOk: (value: T) => HttpResponse): HttpResponse {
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
        ...(parsed.value.avatarUrl !== undefined && { avatarUrl: parsed.value.avatarUrl }),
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
      { profiles: deps.profiles },
      { callerId: caller.userId, query: parsed.value.q, limit: parsed.value.limit },
    );
    return respondFrom(result, (users) => okResponse(users));
  });
}

export async function getContacts(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const result = await listContacts(
      { contacts: deps.contacts, profiles: deps.profiles },
      { ownerId: caller.userId },
    );
    return respondFrom(result, (contacts) => okResponse(contacts.map(toContactDto)));
  });
}

export async function postContacts(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const parsed = parseAddContactBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await addContact(
      { contacts: deps.contacts, clock: deps.clock },
      { ownerId: caller.userId, contactId: parsed.value.contactId },
    );
    return respondFrom(result, () => okResponse({ contactId: parsed.value.contactId }, 201));
  });
}

export async function deleteContact(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const contactId = request.params['id'];
    if (contactId === undefined || contactId.length === 0) {
      return errorResponse(appError(ErrorCode.Invalid, 'missing contact id'));
    }

    const result = await removeContact({ contacts: deps.contacts }, { ownerId: caller.userId, contactId });
    return respondFrom(result, noContentResponse);
  });
}
