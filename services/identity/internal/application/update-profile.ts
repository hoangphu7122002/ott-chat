import { err, forbidden, invalid, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { createAvatarUrl } from '@identity/domain/avatar-url.js';
import { createDisplayName } from '@identity/domain/display-name.js';
import { isDeleted } from '@identity/domain/profile.js';
import type { ProfileRepository } from './ports.js';

export interface UpdateProfileInput {
  readonly callerId: string;
  readonly targetId: string;
  /** Absent: leave the name as it is. */
  readonly displayName?: string;
  /** Absent: leave the avatar as it is. `null`: clear it. */
  readonly avatarUrl?: string | null;
}

/**
 * FR-1.3: "view and edit profile (display name, avatar)". A caller may only
 * edit their own profile. A soft-deleted profile (NFR-10) reads as not-found,
 * the same as `getProfile` — even for its owner. Both fields are validated
 * before either is written, so an invalid avatar does not leave a half-saved
 * rename behind.
 */
export const updateProfile = async (
  ports: { profiles: ProfileRepository },
  input: UpdateProfileInput,
): Promise<Result<void, AppError>> => {
  if (input.callerId !== input.targetId) {
    return err(forbidden("cannot update another user's profile"));
  }
  if (input.displayName === undefined && input.avatarUrl === undefined) {
    return err(invalid('nothing to update'));
  }

  const existing = await ports.profiles.findById(input.targetId);
  if (!existing.ok) return existing;
  if (isDeleted(existing.value)) return err(notFound('profile'));

  const name = input.displayName === undefined ? undefined : createDisplayName(input.displayName);
  if (name !== undefined && !name.ok) return name;
  const avatar = input.avatarUrl === undefined ? undefined : createAvatarUrl(input.avatarUrl);
  if (avatar !== undefined && !avatar.ok) return avatar;

  if (name !== undefined) {
    const renamed = await ports.profiles.updateDisplayName(input.targetId, name.value);
    if (!renamed.ok) return renamed;
  }
  if (avatar !== undefined) {
    const changed = await ports.profiles.updateAvatar(input.targetId, avatar.value);
    if (!changed.ok) return changed;
  }
  return ok(undefined);
};
