import { isErr, type AppError, type Result, ok } from '@ott/kernel';
import { isDeleted } from '../domain/profile.js';
import type { ProfileRepository } from './ports.js';

export interface SearchUsersInput {
  readonly callerId: string;
  readonly query: string;
  readonly limit: number;
}

/**
 * FR-1.5: search by email or name. Never returns another user's full email
 * address — only the caller's own match carries `email`.
 */
export interface UserSearchResult {
  readonly id: string;
  readonly displayName: string;
  readonly email?: string;
}

export const searchUsers = async (
  ports: { profiles: ProfileRepository },
  input: SearchUsersInput,
): Promise<Result<UserSearchResult[], AppError>> => {
  const result = await ports.profiles.findByEmailOrName(input.query, input.limit);
  if (isErr(result)) return result;

  const visible = result.value.filter((profile) => !isDeleted(profile));
  const mapped = visible.map((profile): UserSearchResult => {
    const isSelf = profile.id === input.callerId;
    return isSelf
      ? { id: profile.id, displayName: profile.displayName.value, email: profile.email.value }
      : { id: profile.id, displayName: profile.displayName.value };
  });

  return ok(mapped);
};
