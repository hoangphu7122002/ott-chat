import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * A friend request (D-120, FR-1.6). A **friend** is someone whose request was
 * accepted: a friendship is an `accepted` request that has not been ended.
 *
 * At most one request per pair is *live* (pending or accepted, not deleted) at
 * a time — the database's partial unique index carries that, and the use cases
 * depend on it. Ending a friendship, or a block, soft-deletes the live row
 * (NFR-10); `declined` and `cancelled` rows stay as history.
 */
export type FriendRequestStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

const STATUSES: readonly FriendRequestStatus[] = ['pending', 'accepted', 'declined', 'cancelled'];

/** The vocabulary lives here, not in a CHECK (D-105). */
export const parseFriendRequestStatus = (raw: string): Result<FriendRequestStatus, AppError> => {
  const found = STATUSES.find((status) => status === raw);
  return found === undefined ? err(invalid(`unknown friend request status: ${raw}`)) : ok(found);
};

export interface FriendRequest {
  readonly id: string;
  readonly fromUserId: string;
  readonly toUserId: string;
  readonly status: FriendRequestStatus;
  readonly createdAt: Date;
  /** When it left `pending`; `null` while pending. */
  readonly respondedAt: Date | null;
  readonly deletedAt: Date | null;
}

export const isLive = (request: FriendRequest): boolean =>
  request.deletedAt === null && (request.status === 'pending' || request.status === 'accepted');

/** The other party, seen from `userId`; `null` when `userId` is neither. */
export const otherParty = (request: FriendRequest, userId: string): string | null => {
  if (request.fromUserId === userId) return request.toUserId;
  if (request.toUserId === userId) return request.fromUserId;
  return null;
};

/** Mirrors `FriendshipState` in the contract; the domain cannot import it. */
export type Friendship = 'none' | 'outgoing' | 'incoming' | 'friends' | 'blocked_by_me';

/**
 * How `viewerId` stands with the other person. A block by the viewer wins;
 * a block *of* the viewer is never announced (D-120), and since blocking ends
 * the relationship, it simply reads as `none`.
 */
export const friendshipFor = (
  viewerId: string,
  live: FriendRequest | null,
  blockedByViewer: boolean,
): Friendship => {
  if (blockedByViewer) return 'blocked_by_me';
  if (live === null || !isLive(live)) return 'none';
  if (live.status === 'accepted') return 'friends';
  return live.fromUserId === viewerId ? 'outgoing' : 'incoming';
};
