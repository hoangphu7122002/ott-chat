import { err, forbidden, isErr, type AppError, type Result } from '@ott/kernel';
import { createDisplayName } from '../domain/display-name.js';
import type { ProfileRepository } from './ports.js';

export interface UpdateProfileInput {
  readonly callerId: string;
  readonly targetId: string;
  readonly displayName: string;
}

/** FR-1.3: a caller may only rename their own profile. */
export const updateProfile = async (
  ports: { profiles: ProfileRepository },
  input: UpdateProfileInput,
): Promise<Result<void, AppError>> => {
  if (input.callerId !== input.targetId) {
    return err(forbidden('cannot update another user\'s profile'));
  }

  const name = createDisplayName(input.displayName);
  if (isErr(name)) return name;

  return ports.profiles.updateDisplayName(input.targetId, name.value);
};
