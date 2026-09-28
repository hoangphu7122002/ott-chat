import { ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import { AVATAR_MAX_BYTES, type AvatarUploadUrlResponse } from '@chat/contract/api/avatar.js';
import { MEDIA_URL_TTL_SECONDS } from '@chat/contract/api/media.js';
import { checkAvatarUpload, newGroupAvatarKey } from '@chat/domain/group-avatar-key.js';
import type { AvatarStorage, ConversationRepository } from './ports.js';
import { requireGroupOwner } from './require-group-owner.js';

export interface RequestGroupAvatarUploadInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly contentType: string;
  readonly sizeBytes: number;
}

/**
 * FR-2.6, D-122: `POST /conversations/:id/avatar/upload-url`, owner only. A
 * presigned POST (NFR-8: 5 minutes) for a fresh key under this group's own
 * prefix. The declared size is refused early; the presign's
 * `content-length-range` is what S3 enforces on the bytes that arrive.
 */
export const requestGroupAvatarUpload = async (
  ports: { conversations: ConversationRepository; avatars: AvatarStorage },
  input: RequestGroupAvatarUploadInput,
): Promise<Result<AvatarUploadUrlResponse, AppError>> => {
  const owner = await requireGroupOwner(ports.conversations, input.conversationId, input.callerId);
  if (!owner.ok) return owner;

  const checked = checkAvatarUpload(input.contentType, input.sizeBytes, AVATAR_MAX_BYTES);
  if (!checked.ok) return checked;

  const key = newGroupAvatarKey(input.conversationId, uuidv7(), checked.value.extension);
  const presigned = await ports.avatars.presignUpload(
    key,
    input.contentType,
    AVATAR_MAX_BYTES,
    MEDIA_URL_TTL_SECONDS.upload,
  );
  if (!presigned.ok) return presigned;
  return ok({ url: presigned.value.url, fields: presigned.value.fields, key });
};
