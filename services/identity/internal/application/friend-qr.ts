import {
  err,
  notFound,
  ok,
  randomUrlToken,
  looksLikeUrlToken,
  type AppError,
  type Clock,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import { getUserProfile, type UserProfileView } from './get-user-profile.js';
import type {
  BlockRepository,
  FriendQrRepository,
  FriendRequestRepository,
  ProfileRepository,
} from './ports.js';
import { IdentityRate, takeRate } from './rate-rules.js';

/**
 * FR-1.17, D-175 — a personal QR for adding friends (Zalo style).
 *
 * The QR encodes a link carrying one **token**; it identifies a person and
 * nothing else. Scanning it opens that person's profile, and the profile's
 * *Add friend* button is the ordinary friend request (`sendFriendRequest`) —
 * block, rate limit and idempotency are that flow's, not repeated here.
 */

/** My current token, created on first use. Idempotent. */
export const getMyFriendQr = async (
  ports: { qr: FriendQrRepository; clock: Clock },
  input: { userId: string },
): Promise<Result<string, AppError>> =>
  ports.qr.getOrCreate(input.userId, randomUrlToken(), ports.clock.now());

/**
 * Regenerate: the old token dies at once (the repository overwrites it), so a
 * QR printed or shared earlier opens nothing. Rate-limited per user.
 */
export const rotateMyFriendQr = async (
  ports: { qr: FriendQrRepository; clock: Clock; limiter?: RateLimiter | undefined },
  input: { userId: string },
): Promise<Result<string, AppError>> => {
  const limited = await takeRate(ports.limiter, IdentityRate.qrRotate, input.userId);
  if (!limited.ok) return limited;

  const token = randomUrlToken();
  const rotated = await ports.qr.rotate(input.userId, token, ports.clock.now());
  return rotated.ok ? ok(token) : rotated;
};

/**
 * Whose QR is this? The profile of its owner, as `getUserProfile` shows anyone
 * (never the email, a block never announced).
 *
 * **One answer for every miss**: a token of the wrong shape, an unknown one, a
 * rotated one and one whose owner deleted their account are all the same
 * 404 `profile`. Every attempt counts against `qrResolve`, hit or miss, so
 * guessing is throttled; at 192 bits it was never feasible, but a reply that
 * told the cases apart would still help an attacker.
 */
export const resolveFriendQr = async (
  ports: {
    qr: FriendQrRepository;
    profiles: ProfileRepository;
    requests: FriendRequestRepository;
    blocks: BlockRepository;
    limiter?: RateLimiter | undefined;
  },
  input: { callerId: string; token: unknown },
): Promise<Result<UserProfileView, AppError>> => {
  const limited = await takeRate(ports.limiter, IdentityRate.qrResolve, input.callerId);
  if (!limited.ok) return limited;

  if (!looksLikeUrlToken(input.token)) return err(notFound('profile'));
  const owner = await ports.qr.findUserId(input.token);
  if (!owner.ok) return owner;
  if (owner.value === null) return err(notFound('profile'));

  // A deleted owner reads as the same not-found `getUserProfile` gives.
  return getUserProfile(ports, { callerId: input.callerId, userId: owner.value });
};
