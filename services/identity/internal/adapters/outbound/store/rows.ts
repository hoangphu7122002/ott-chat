import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { Block } from '@identity/domain/block.js';
import { parseFriendRequestStatus, type FriendRequest } from '@identity/domain/friend-request.js';
import type { Profile } from '@identity/domain/profile.js';
import type { blocks, friendRequests, profiles } from './schema.js';

/**
 * Row shapes are inferred from the schema, never declared by hand. A hand-written
 * interface drifts from the database the moment a migration renames a column, and
 * nothing notices until a query returns undefined at runtime.
 */
type ProfileRow = typeof profiles.$inferSelect;
type FriendRequestRow = typeof friendRequests.$inferSelect;
type BlockRow = typeof blocks.$inferSelect;

/** Timestamps arrive as ISO strings; the domain speaks `Date`. */
const toDate = (value: string | null): Date | null => (value === null ? null : new Date(value));

export const toProfile = (row: ProfileRow): Profile => ({
  id: row.id,
  email: { value: row.email },
  displayName: { value: row.displayName },
  avatarUrl: row.avatarUrl,
  coverUrl: row.coverUrl,
  showReadReceipts: row.showReadReceipts,
  showLastSeen: row.showLastSeen,
  deletedAt: toDate(row.deletedAt),
});

/**
 * The database has no CHECK on `status` (D-105), so a row can hold a value
 * the domain does not know. That is corrupt data, not a caller's mistake:
 * INTERNAL, never INVALID.
 */
export const toFriendRequest = (row: FriendRequestRow): Result<FriendRequest, AppError> => {
  const status = parseFriendRequestStatus(row.status);
  if (!status.ok) {
    return err(appError(ErrorCode.Internal, `friend_requests ${row.id}: ${status.error.message}`));
  }
  return ok({
    id: row.id,
    fromUserId: row.fromUserId,
    toUserId: row.toUserId,
    status: status.value,
    createdAt: new Date(row.createdAt),
    respondedAt: toDate(row.respondedAt),
    deletedAt: toDate(row.deletedAt),
  });
};

/** Every row, or the first one that fails to map. */
export const toFriendRequests = (rows: readonly FriendRequestRow[]): Result<FriendRequest[], AppError> => {
  const mapped: FriendRequest[] = [];
  for (const row of rows) {
    const one = toFriendRequest(row);
    if (!one.ok) return one;
    mapped.push(one.value);
  }
  return ok(mapped);
};

export const toBlock = (row: BlockRow): Block => ({
  blockerId: row.blockerId,
  blockedId: row.blockedId,
  createdAt: new Date(row.createdAt),
});
