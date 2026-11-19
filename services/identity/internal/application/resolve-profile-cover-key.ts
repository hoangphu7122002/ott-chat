import { err, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { COVER_MAX_BYTES } from '@identity/contract/api/profile.js';
import { checkProfileAvatarKey, checkStoredAvatar } from '@identity/domain/profile-avatar-key.js';
import type { AvatarStorage } from './ports.js';

export interface ResolveProfileCoverKeyInput {
  readonly callerId: string;
  readonly key: string;
}

/**
 * FR-1.3, D-166, D-53: `PATCH /me { coverKey }`, before anything is stored. As
 * `resolveProfileAvatarKey`: the key must be under the caller's own prefix
 * (checked before storage is asked anything), an object must actually be there,
 * and what S3 holds must still be an image under the cap. Only then is the key
 * turned into the public URL `updateProfile` stores.
 *
 * Not cleaned up after: replacing or removing a cover leaves the old object in
 * the bucket, exactly as replacing an avatar does. It is under the user's own
 * prefix, so the account-deletion purge removes it (D-147).
 */
export const resolveProfileCoverKey = async (
  ports: { avatars: AvatarStorage },
  input: ResolveProfileCoverKeyInput,
): Promise<Result<string, AppError>> => {
  const owned = checkProfileAvatarKey(input.callerId, input.key, 'cover');
  if (!owned.ok) return owned;

  const stored = await ports.avatars.head(input.key);
  if (!stored.ok) return stored;
  if (stored.value === null) return err(notFound('cover object'));

  const valid = checkStoredAvatar(stored.value, COVER_MAX_BYTES, 'cover');
  if (!valid.ok) return valid;

  return ok(ports.avatars.publicUrl(input.key));
};
