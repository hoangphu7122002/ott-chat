import { ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import { AVATAR_MAX_BYTES, type AvatarUploadUrlResponse } from '@chat/contract/api/avatar.js';
import { checkAvatarUpload, newProfileAvatarKey } from '@identity/domain/profile-avatar-key.js';
import type { AvatarStorage } from './ports.js';

/** NFR-8: an upload URL lives 5 minutes, the same as a media upload's. */
export const AVATAR_UPLOAD_TTL_SECONDS = 5 * 60;

export interface RequestProfileAvatarUploadInput {
  readonly callerId: string;
  readonly contentType: string;
  readonly sizeBytes: number;
}

/**
 * FR-1.3, D-122: `POST /me/avatar/upload-url`. A presigned POST for a fresh
 * key under the caller's own prefix, `avatars/users/<callerId>/<uuid>.<ext>`.
 * The key comes from the verified caller, never from the request, so nobody
 * can upload into another person's prefix. The declared size is refused
 * early here; the presign's `content-length-range` is what S3 enforces on
 * the bytes that actually arrive.
 *
 * `AVATAR_MAX_BYTES` is chat's contract constant (T0 put the avatar limits
 * there, for profile and group alike), read as a contract, never an internal.
 */
export const requestProfileAvatarUpload = async (
  ports: { avatars: AvatarStorage },
  input: RequestProfileAvatarUploadInput,
): Promise<Result<AvatarUploadUrlResponse, AppError>> => {
  const checked = checkAvatarUpload(input.contentType, input.sizeBytes, AVATAR_MAX_BYTES);
  if (!checked.ok) return checked;

  const key = newProfileAvatarKey(input.callerId, uuidv7(), checked.value.extension);
  const presigned = await ports.avatars.presignUpload(
    key,
    input.contentType,
    AVATAR_MAX_BYTES,
    AVATAR_UPLOAD_TTL_SECONDS,
  );
  if (!presigned.ok) return presigned;
  return ok({ url: presigned.value.url, fields: presigned.value.fields, key });
};
