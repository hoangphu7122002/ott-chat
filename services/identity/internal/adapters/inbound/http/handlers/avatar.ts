import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import {
  authenticate,
  errorResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { requestProfileAvatarUpload } from '@identity/application/request-profile-avatar-upload.js';
import { resolveProfileAvatarKey } from '@identity/application/resolve-profile-avatar-key.js';
import type { AvatarUploadUrlResponse } from '@chat/contract/api/avatar.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import { parseAvatarUploadUrlBody } from '@identity/adapters/inbound/http/translate/request.js';

/**
 * Profile avatars (D-122). `deps.avatars` is absent wherever no bucket is
 * configured: the capability is missing in that environment, so 404, the
 * same answer chat's media routes give.
 */
const avatarsUnavailable = (): AppError =>
  appError(ErrorCode.NotFound, 'avatars are not available in this environment');

/** `POST /me/avatar/upload-url` → 201 `AvatarUploadUrlResponse`. */
export async function postMeAvatarUploadUrl(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);
  if (deps.avatars === undefined) return errorResponse(avatarsUnavailable());

  const parsed = parseAvatarUploadUrlBody(request.body);
  if (!parsed.ok) return errorResponse(parsed.error);

  const result = await requestProfileAvatarUpload(
    { avatars: deps.avatars },
    { callerId: caller.value.userId, ...parsed.value },
  );
  if (!result.ok) return errorResponse(result.error);
  const body: AvatarUploadUrlResponse = result.value;
  return okResponse(body, 201);
}

/**
 * The avatar `PATCH /me` should store: the public URL of `avatarKey` once it
 * checks out, else `avatarUrl` as sent (a pasted URL, or `null` to clear),
 * else `undefined` (leave it).
 */
export async function avatarUrlFromBody(
  deps: IdentityDeps,
  callerId: string,
  body: { readonly avatarUrl?: string | null | undefined; readonly avatarKey?: string | undefined },
): Promise<Result<string | null | undefined, AppError>> {
  if (body.avatarKey === undefined) return ok(body.avatarUrl);
  if (deps.avatars === undefined) return err(avatarsUnavailable());
  return resolveProfileAvatarKey({ avatars: deps.avatars }, { callerId, key: body.avatarKey });
}
