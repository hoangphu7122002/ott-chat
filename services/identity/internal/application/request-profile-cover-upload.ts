import { ok, uuidv7, type AppError, type RateLimiter, type Result } from '@ott/kernel';
import type { AvatarUploadUrlResponse } from '@chat/contract/api/avatar.js';
import { COVER_MAX_BYTES } from '@identity/contract/api/profile.js';
import { checkAvatarUpload, newProfileAvatarKey } from '@identity/domain/profile-avatar-key.js';
import type { AvatarStorage } from './ports.js';
import { AVATAR_UPLOAD_TTL_SECONDS } from './request-profile-avatar-upload.js';
import { IdentityRate, takeRate } from './rate-rules.js';

export interface RequestProfileCoverUploadInput {
  readonly callerId: string;
  readonly contentType: string;
  readonly sizeBytes: number;
}

/**
 * FR-1.3, D-167: `POST /me/cover/upload-url`. A presigned POST for a fresh key
 * under the caller's own prefix, `avatars/users/<callerId>/<uuid>.<ext>`: the
 * cover shares the avatar's prefix, so the bucket policy, the CloudFront path
 * rule and the account-deletion purge already cover it. The key comes from the
 * verified caller, never from the request. The declared size is refused early;
 * the presign's `content-length-range` is what S3 enforces on the bytes.
 *
 * Metered per user (`IdentityRate.coverUpload`): an absent limiter is unlimited.
 */
export const requestProfileCoverUpload = async (
  ports: { avatars: AvatarStorage; limiter?: RateLimiter | undefined },
  input: RequestProfileCoverUploadInput,
): Promise<Result<AvatarUploadUrlResponse, AppError>> => {
  const checked = checkAvatarUpload(input.contentType, input.sizeBytes, COVER_MAX_BYTES, 'cover');
  if (!checked.ok) return checked;

  const limited = await takeRate(ports.limiter, IdentityRate.coverUpload, input.callerId);
  if (!limited.ok) return limited;

  const key = newProfileAvatarKey(input.callerId, uuidv7(), checked.value.extension);
  const presigned = await ports.avatars.presignUpload(
    key,
    input.contentType,
    COVER_MAX_BYTES,
    AVATAR_UPLOAD_TTL_SECONDS,
  );
  if (!presigned.ok) return presigned;
  return ok({ url: presigned.value.url, fields: presigned.value.fields, key });
};
