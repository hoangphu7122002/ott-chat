import { err, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { AVATAR_MAX_BYTES } from '@chat/contract/api/avatar.js';
import { checkProfileAvatarKey, checkStoredAvatar } from '@identity/domain/profile-avatar-key.js';
import type { AvatarStorage } from './ports.js';

export interface ResolveProfileAvatarKeyInput {
  readonly callerId: string;
  readonly key: string;
}

/**
 * FR-1.3, D-122, D-53: `PATCH /me { avatarKey }`, before anything is stored.
 * The key must be under the caller's own prefix (checked before storage is
 * asked anything, so nobody learns which of another user's keys exist), an
 * object must actually be there, and what S3 holds must still be an avatar.
 * Only then is the key turned into the public URL `updateProfile` stores.
 */
export const resolveProfileAvatarKey = async (
  ports: { avatars: AvatarStorage },
  input: ResolveProfileAvatarKeyInput,
): Promise<Result<string, AppError>> => {
  const owned = checkProfileAvatarKey(input.callerId, input.key);
  if (!owned.ok) return owned;

  const stored = await ports.avatars.head(input.key);
  if (!stored.ok) return stored;
  if (stored.value === null) return err(notFound('avatar object'));

  const valid = checkStoredAvatar(stored.value, AVATAR_MAX_BYTES);
  if (!valid.ok) return valid;

  return ok(ports.avatars.publicUrl(input.key));
};
