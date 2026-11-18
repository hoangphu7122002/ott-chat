import {
  err,
  invalid,
  notFound,
  ok,
  uuidv7,
  type AppError,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import { blockedError } from '@identity/domain/block.js';
import type { FriendRequest } from '@identity/domain/friend-request.js';
import { isDeleted } from '@identity/domain/profile.js';
import type { ListedFriendRequest } from './list-friend-requests.js';
import { viewFriendRequest } from './view-friend-request.js';
import type { BlockRepository, Clock, FriendRequestRepository, ProfileRepository } from './ports.js';
import { IdentityRate, takeRate } from './rate-rules.js';

export interface SendFriendRequestInput {
  readonly fromUserId: string;
  readonly toUserId: string;
}

type Ports = {
  requests: FriendRequestRepository;
  blocks: BlockRepository;
  profiles: ProfileRepository;
  /** E06, FR-11.1 — per-user friend-request limit. Absent: unlimited. */
  limiter?: RateLimiter | undefined;
  clock: Clock;
};

/**
 * FR-1.6, D-120: ask someone to be a friend.
 *
 * - Yourself: INVALID. Someone with no active profile: NOT_FOUND.
 * - A block either way: 403 `BLOCKED`, the same answer from both sides.
 * - **Idempotent per pair.** Already friends, or already asked: the existing
 *   row comes back, nothing new is written.
 * - **They already asked you:** that is a yes, so their request is accepted
 *   instead of a second one being opened.
 */
export const sendFriendRequest = async (
  ports: Ports,
  input: SendFriendRequestInput,
): Promise<Result<ListedFriendRequest, AppError>> => {
  const limited = await takeRate(ports.limiter, IdentityRate.friendRequest, input.fromUserId);
  if (!limited.ok) return limited;

  const settled = await send(ports, input);
  if (!settled.ok) return settled;
  return viewFriendRequest(ports.profiles, settled.value, input.fromUserId);
};

const send = async (
  ports: Ports,
  input: SendFriendRequestInput,
): Promise<Result<FriendRequest, AppError>> => {
  if (input.fromUserId === input.toUserId) {
    return err(invalid('cannot send a friend request to yourself'));
  }

  const target = await ports.profiles.findById(input.toUserId);
  if (!target.ok) return target;
  if (isDeleted(target.value)) return err(notFound('profile'));

  const blocked = await ports.blocks.existsBetween(input.fromUserId, input.toUserId);
  if (!blocked.ok) return blocked;
  if (blocked.value) return err(blockedError());

  const settled = await settleExisting(ports, input);
  if (!settled.ok) return settled;
  if (settled.value !== null) return ok(settled.value);

  const created = await ports.requests.create(uuidv7(), input.fromUserId, input.toUserId, ports.clock.now());
  if (created.ok || created.error.code !== 'CONFLICT') return created;

  // Lost a race: a live row appeared between the read and the insert (most
  // likely the other person asking at the same instant). Settle against it once.
  const retried = await settleExisting(ports, input);
  if (!retried.ok) return retried;
  return retried.value === null ? created : ok(retried.value);
};

/** What an existing live row means for this send; `null` when there is none. */
async function settleExisting(
  ports: Ports,
  input: SendFriendRequestInput,
): Promise<Result<FriendRequest | null, AppError>> {
  const live = await ports.requests.findLiveBetween(input.fromUserId, input.toUserId);
  if (!live.ok || live.value === null) return live;

  const existing = live.value;
  if (existing.status === 'accepted' || existing.fromUserId === input.fromUserId) return ok(existing);

  // Theirs, pending: accept it.
  const accepted = await ports.requests.respond(existing.id, 'accepted', ports.clock.now());
  if (!accepted.ok) return accepted;
  // Withdrawn in between: nothing live any more, so a fresh request is right.
  return ok(accepted.value);
}
