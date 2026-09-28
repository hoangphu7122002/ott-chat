import { ok, type AppError, type Result } from '@ott/kernel';
import type { Clock, FriendRequestRepository } from './ports.js';

export interface RemoveFriendInput {
  readonly callerId: string;
  readonly userId: string;
  /**
   * Also withdraw the caller's own pending request to `userId`. The legacy
   * `DELETE /contacts/:id` sets it: "remove this person from my list" meant
   * either one before D-120.
   */
  readonly cancelOutgoing?: boolean;
}

/**
 * D-120: unfriend. Ends the friendship (soft delete, NFR-10). Idempotent: not
 * being friends is a no-op success. Someone else's pending request to the
 * caller is never touched here — that is theirs to cancel or the caller's to
 * decline.
 */
export const removeFriend = async (
  ports: { requests: FriendRequestRepository; clock: Clock },
  input: RemoveFriendInput,
): Promise<Result<void, AppError>> => {
  const live = await ports.requests.findLiveBetween(input.callerId, input.userId);
  if (!live.ok) return live;
  const row = live.value;
  if (row === null) return ok(undefined);

  if (row.status === 'accepted') {
    return ports.requests.endBetween(input.callerId, input.userId, ports.clock.now());
  }

  if (input.cancelOutgoing === true && row.fromUserId === input.callerId) {
    const cancelled = await ports.requests.respond(row.id, 'cancelled', ports.clock.now());
    return cancelled.ok ? ok(undefined) : cancelled;
  }
  return ok(undefined);
};
