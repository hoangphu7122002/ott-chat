import { err, forbidden, notFound, type AppError, type Result } from '@ott/kernel';
import { createDisplayName } from '@identity/domain/display-name.js';
import { isDeleted } from '@identity/domain/profile.js';
import type { ProfileRepository } from './ports.js';

export interface UpdateProfileInput {
  readonly callerId: string;
  readonly targetId: string;
  readonly displayName: string;
}

/**
 * FR-1.3: a caller may only rename their own profile. A soft-deleted profile
 * (NFR-10) reads as not-found, the same as `getProfile` — even for its owner.
 */
export const updateProfile = async (
  ports: { profiles: ProfileRepository },
  input: UpdateProfileInput,
): Promise<Result<void, AppError>> => {
  if (input.callerId !== input.targetId) {
    return err(forbidden("cannot update another user's profile"));
  }

  const existing = await ports.profiles.findById(input.targetId);
  if (!existing.ok) return existing;
  if (isDeleted(existing.value)) return err(notFound('profile'));

  const name = createDisplayName(input.displayName);
  if (!name.ok) return name;

  return ports.profiles.updateDisplayName(input.targetId, name.value);
};
