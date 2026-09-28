import { appError, err, ErrorCode, invalid, ok, type AppError, type Result } from '@ott/kernel';
import {
  authenticate,
  errorResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { requestGroupAvatarUpload } from '@chat/application/request-group-avatar-upload.js';
import { resolveGroupAvatarKey } from '@chat/application/resolve-group-avatar-key.js';
import type { AvatarUploadUrlResponse } from '@chat/contract/api/avatar.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import { parseAvatarUploadUrlBody } from '@chat/adapters/inbound/http/translate/request.js';

/**
 * Group avatars (D-122, FR-2.6). `deps.avatars` is absent wherever no bucket
 * is configured: the capability is missing in that environment, so 404, the
 * same answer the release-#6 media routes give.
 */
const avatarsUnavailable = (): AppError =>
  appError(ErrorCode.NotFound, 'avatars are not available in this environment');

/** `POST /conversations/:id/avatar/upload-url` → 201 `AvatarUploadUrlResponse`. Owner only. */
export async function postConversationAvatarUploadUrl(
  deps: ChatDeps,
  request: HttpRequest,
): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);

  const conversationId = request.params['id'];
  if (conversationId === undefined || conversationId.length === 0) {
    return errorResponse(invalid('missing id'));
  }
  if (deps.avatars === undefined) return errorResponse(avatarsUnavailable());

  const parsed = parseAvatarUploadUrlBody(request.body);
  if (!parsed.ok) return errorResponse(parsed.error);

  const result = await requestGroupAvatarUpload(
    { conversations: deps.conversations, avatars: deps.avatars },
    { conversationId, callerId: caller.value.userId, ...parsed.value },
  );
  if (!result.ok) return errorResponse(result.error);
  const body: AvatarUploadUrlResponse = result.value;
  return okResponse(body, 201);
}

/**
 * The avatar `PATCH /conversations/:id` should store: the public URL of
 * `avatarKey` once it checks out, else `avatarUrl` as sent (`null` clears),
 * else `undefined` (leave it). Resolved before the rename, so a bad key never
 * leaves a half-applied PATCH behind.
 */
export async function groupAvatarUrlFromBody(
  deps: ChatDeps,
  target: { readonly conversationId: string; readonly callerId: string },
  body: { readonly avatarUrl?: string | null | undefined; readonly avatarKey?: string | undefined },
): Promise<Result<string | null | undefined, AppError>> {
  if (body.avatarKey === undefined) return ok(body.avatarUrl);
  if (deps.avatars === undefined) return err(avatarsUnavailable());
  return resolveGroupAvatarKey(
    { conversations: deps.conversations, avatars: deps.avatars },
    { ...target, key: body.avatarKey },
  );
}
