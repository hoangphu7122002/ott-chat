import { err, notFound, type AppError, type Result } from '@ott/kernel';
import type { Profile } from '@identity/domain/profile.js';
import { isDeleted } from '@identity/domain/profile.js';
import type { ProfileRepository } from './ports.js';

export interface GetProfileInput {
  readonly id: string;
}

/** FR-1.3: view a profile. A soft-deleted profile reads as not-found. */
export const getProfile = async (
  ports: { profiles: ProfileRepository },
  input: GetProfileInput,
): Promise<Result<Profile, AppError>> => {
  const result = await ports.profiles.findById(input.id);
  if (!result.ok) return result;
  if (isDeleted(result.value)) return err(notFound('profile'));
  return result;
};
