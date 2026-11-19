import { ok, type AppError, type RateLimiter, type Result } from '@ott/kernel';
import { isDeleted, type Profile } from '@identity/domain/profile.js';
import type { FriendRequestRepository, ProfileRepository } from './ports.js';
import { IdentityRate, takeRate } from './rate-rules.js';

export interface SuggestPeopleInput {
  readonly callerId: string;
  readonly limit: number;
}

export interface SuggestedPerson {
  readonly profile: Profile;
  readonly mutualCount: number;
}

/**
 * D-160, FR-1.15: "people you may know" — friends of the caller's friends, most
 * mutual friends first. Identity's own data only. The repository decides who is
 * eligible (not me, not a friend, no pending request, no block, no deleted
 * account); this reads their profiles in one query and keeps the ranking. A
 * profile that vanished between the two reads is simply skipped.
 */
export const suggestPeople = async (
  ports: {
    requests: FriendRequestRepository;
    profiles: ProfileRepository;
    /** Absent: unlimited (E06). */
    limiter?: RateLimiter | undefined;
  },
  input: SuggestPeopleInput,
): Promise<Result<SuggestedPerson[], AppError>> => {
  const limited = await takeRate(ports.limiter, IdentityRate.suggestions, input.callerId);
  if (!limited.ok) return limited;

  const candidates = await ports.requests.suggestByMutualFriends(input.callerId, input.limit);
  if (!candidates.ok) return candidates;
  if (candidates.value.length === 0) return ok([]);

  const found = await ports.profiles.findByIds(candidates.value.map((candidate) => candidate.userId));
  if (!found.ok) return found;
  const byId = new Map(found.value.map((profile) => [profile.id, profile]));

  return ok(
    candidates.value.flatMap(({ userId, mutualCount }) => {
      const profile = byId.get(userId);
      return profile === undefined || isDeleted(profile) ? [] : [{ profile, mutualCount }];
    }),
  );
};
