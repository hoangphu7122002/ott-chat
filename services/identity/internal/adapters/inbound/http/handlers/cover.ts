import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import {
  authenticate,
  errorResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { requestProfileCoverUpload } from '@identity/application/request-profile-cover-upload.js';
import { resolveProfileCoverKey } from '@identity/application/resolve-profile-cover-key.js';
import type { AvatarUploadUrlResponse } from '@chat/contract/api/avatar.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import { parseAvatarUploadUrlBody } from '@identity/adapters/inbound/http/translate/request.js';

/**
 * The profile cover (D-166). It rides on the avatar's storage (`deps.avatars`),
 * so it is absent exactly where avatars are: 404, the same answer.
 */
const coversUnavailable = (): AppError =>
  appError(ErrorCode.NotFound, 'covers are not available in this environment');

/** `POST /me/cover/upload-url` → 201 `AvatarUploadUrlResponse` (the same shape as an avatar's). */
export async function postMeCoverUploadUrl(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);
  if (deps.avatars === undefined) return errorResponse(coversUnavailable());

  const parsed = parseAvatarUploadUrlBody(request.body);
  if (!parsed.ok) return errorResponse(parsed.error);

  const result = await requestProfileCoverUpload(
    { avatars: deps.avatars, limiter: deps.limiter },
    { callerId: caller.value.userId, ...parsed.value },
  );
  if (!result.ok) return errorResponse(result.error);
  const body: AvatarUploadUrlResponse = result.value;
  return okResponse(body, 201);
}

/**
 * The cover `PATCH /me` should store: the public URL of `coverKey` once it
 * checks out, else `coverUrl` as sent (`null` removes it), else `undefined`
 * (leave it).
 */
export async function coverUrlFromBody(
  deps: IdentityDeps,
  callerId: string,
  body: { readonly coverUrl?: null | undefined; readonly coverKey?: string | undefined },
): Promise<Result<string | null | undefined, AppError>> {
  if (body.coverKey === undefined) return ok(body.coverUrl);
  if (deps.avatars === undefined) return err(coversUnavailable());
  return resolveProfileCoverKey({ avatars: deps.avatars }, { callerId, key: body.coverKey });
}
