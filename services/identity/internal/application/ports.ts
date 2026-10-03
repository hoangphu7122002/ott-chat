import type { AppError, Clock, Result } from '@ott/kernel';
import type { AvatarUrl } from '@identity/domain/avatar-url.js';
import type { Block } from '@identity/domain/block.js';
import type { DisplayName } from '@identity/domain/display-name.js';
import type { FriendRequest } from '@identity/domain/friend-request.js';
import type { Profile } from '@identity/domain/profile.js';

export type { Clock };

/** What a use case needs from wherever profiles are stored. */
export interface ProfileRepository {
  findById(id: string): Promise<Result<Profile, AppError>>;
  findByEmailOrName(query: string, limit: number): Promise<Result<Profile[], AppError>>;
  /** Every active profile among `ids`, in no particular order; an id with none is simply absent. */
  findByIds(ids: readonly string[]): Promise<Result<Profile[], AppError>>;
  updateDisplayName(id: string, name: DisplayName): Promise<Result<void, AppError>>;
  updateAvatar(id: string, avatar: AvatarUrl): Promise<Result<void, AppError>>;
}

/** How a request's recipient answers it, or its sender takes it back. */
export type FriendRequestResponse = 'accepted' | 'declined' | 'cancelled';

/**
 * Friend requests and the friendships they become (D-120, FR-1.6).
 *
 * The invariant every method leans on: **at most one live row per unordered
 * pair** — a pending request or an accepted one, not soft-deleted. Every read
 * here ignores soft-deleted rows (NFR-10).
 */
export interface FriendRequestRepository {
  findById(id: string): Promise<Result<FriendRequest | null, AppError>>;
  /** The live row between `a` and `b`, in either direction; `null` when there is none. */
  findLiveBetween(a: string, b: string): Promise<Result<FriendRequest | null, AppError>>;
  /**
   * Inserts a pending request. CONFLICT when the pair already has a live row —
   * which is how two people asking each other at the same instant is caught.
   */
  create(
    id: string,
    fromUserId: string,
    toUserId: string,
    now: Date,
  ): Promise<Result<FriendRequest, AppError>>;
  /**
   * Moves a **pending** request to `status`. Returns the updated row, or `null`
   * when it was no longer pending (answered, withdrawn or ended meanwhile) —
   * never a second transition.
   */
  respond(
    id: string,
    status: FriendRequestResponse,
    now: Date,
  ): Promise<Result<FriendRequest | null, AppError>>;
  /** Soft-deletes the live row between `a` and `b`, if any. Idempotent. */
  endBetween(a: string, b: string, now: Date): Promise<Result<void, AppError>>;
  /** Pending requests to (`incoming`) or from (`outgoing`) `userId`, newest first. */
  listPending(userId: string, direction: 'incoming' | 'outgoing'): Promise<Result<FriendRequest[], AppError>>;
  /** `userId`'s live accepted requests, either direction: their friends. */
  listFriends(userId: string): Promise<Result<FriendRequest[], AppError>>;
}

/** Blocks (D-120). Every read ignores unblocked (soft-deleted) rows. */
export interface BlockRepository {
  /** Idempotent: blocking twice keeps one row; blocking again after an unblock revives it. */
  block(blockerId: string, blockedId: string, now: Date): Promise<Result<void, AppError>>;
  /** Idempotent: unblocking someone never blocked succeeds. */
  unblock(blockerId: string, blockedId: string, now: Date): Promise<Result<void, AppError>>;
  /** Whether `blockerId` currently blocks `blockedId` — one direction. */
  has(blockerId: string, blockedId: string): Promise<Result<boolean, AppError>>;
  /** Whether either of the two currently blocks the other. */
  existsBetween(a: string, b: string): Promise<Result<boolean, AppError>>;
  /** Who `blockerId` blocks, newest first. */
  list(blockerId: string): Promise<Result<Block[], AppError>>;
}

/** Who may use the admin app (D-125). A revoked (soft-deleted) row is no admin. */
export interface AdminDirectory {
  isAdmin(userId: string): Promise<Result<boolean, AppError>>;
}

/**
 * Where profile pictures are stored (D-122). The bytes never pass through this
 * service (AGENTS rule 10): it presigns an upload the browser sends straight
 * to storage, and later looks the object up before trusting its key (D-53).
 *
 * - `presignUpload` pins `contentType` and caps the size at `maxBytes`.
 * - `head` answers `null` when no object exists under `key`, never an error.
 * - `publicUrl` is pure: the URL anyone may load `key` from.
 */
export interface AvatarStorage {
  presignUpload(
    key: string,
    contentType: string,
    maxBytes: number,
    expiresSeconds: number,
  ): Promise<Result<{ url: string; fields: Record<string, string> }, AppError>>;
  head(key: string): Promise<Result<{ contentType: string; sizeBytes: number } | null, AppError>>;
  publicUrl(key: string): string;
}
