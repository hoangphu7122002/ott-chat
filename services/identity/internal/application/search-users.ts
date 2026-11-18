import { type AppError, type RateLimiter, type Result, ok } from '@ott/kernel';
import { isDeleted } from '@identity/domain/profile.js';
import type { ProfileRepository } from './ports.js';
import { IdentityRate, takeRate } from './rate-rules.js';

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
  /** `limiter` (E06, FR-11.1) bounds directory scraping per caller. Absent: unlimited. */
  ports: { profiles: ProfileRepository; limiter?: RateLimiter | undefined },
  input: SearchUsersInput,
): Promise<Result<UserSearchResult[], AppError>> => {
  const limited = await takeRate(ports.limiter, IdentityRate.search, input.callerId);
  if (!limited.ok) return limited;

  const result = await ports.profiles.findByEmailOrName(input.query, input.limit);
  if (!result.ok) return result;

  const visible = result.value.filter((profile) => !isDeleted(profile));
  const mapped = visible.map((profile): UserSearchResult => {
    const isSelf = profile.id === input.callerId;
    return isSelf
      ? { id: profile.id, displayName: profile.displayName.value, email: profile.email.value }
      : { id: profile.id, displayName: profile.displayName.value };
  });

  return ok(mapped);
};
