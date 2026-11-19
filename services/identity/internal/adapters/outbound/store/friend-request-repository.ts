import { and, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { FriendRequest } from '@identity/domain/friend-request.js';
import { MAX_FRIENDS_SCANNED } from '@identity/domain/friend-suggestion.js';
import type {
  FriendRequestRepository,
  FriendRequestResponse,
  PersonSuggestion,
} from '@identity/application/ports.js';
import { friendRequests as requests } from './schema.js';
import { toFriendRequest, toFriendRequests } from './rows.js';

const LIVE_STATUSES = ['pending', 'accepted'];

/** Either direction between `a` and `b`. */
const between = (a: string, b: string): SQL | undefined =>
  or(
    and(eq(requests.fromUserId, a), eq(requests.toUserId, b)),
    and(eq(requests.fromUserId, b), eq(requests.toUserId, a)),
  );

const live = (): SQL | undefined => and(isNull(requests.deletedAt), inArray(requests.status, LIVE_STATUSES));

/**
 * D-120. Every read filters `deleted_at` (NFR-10). "One live row per pair" is
 * the migration's partial unique index; `create` turns a collision with it
 * into CONFLICT rather than a driver error.
 */
export const createFriendRequestRepository = (db: Database): FriendRequestRepository => ({
  async findById(id: string): Promise<Result<FriendRequest | null, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(requests)
        .where(and(eq(requests.id, id), isNull(requests.deletedAt)))
        .limit(1);
      return row === undefined ? ok(null) : toFriendRequest(row);
    } catch (error) {
      return err(toAppError('findById', error));
    }
  },

  async findLiveBetween(a: string, b: string): Promise<Result<FriendRequest | null, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(requests)
        .where(and(between(a, b), live()))
        .limit(1);
      return row === undefined ? ok(null) : toFriendRequest(row);
    } catch (error) {
      return err(toAppError('findLiveBetween', error));
    }
  },

  async create(
    id: string,
    fromUserId: string,
    toUserId: string,
    now: Date,
  ): Promise<Result<FriendRequest, AppError>> {
    try {
      // `do nothing` with no target covers the partial expression index,
      // which a target list cannot name.
      const [row] = await db
        .insert(requests)
        .values({ id, fromUserId, toUserId, status: 'pending', createdAt: now.toISOString() })
        .onConflictDoNothing()
        .returning();
      return row === undefined
        ? err(appError(ErrorCode.Conflict, 'these two users already have a live friend request'))
        : toFriendRequest(row);
    } catch (error) {
      return err(toAppError('create', error));
    }
  },

  async respond(
    id: string,
    status: FriendRequestResponse,
    now: Date,
  ): Promise<Result<FriendRequest | null, AppError>> {
    try {
      // `status = 'pending'` in the WHERE is the compare-and-set: two answers
      // racing each other move it once.
      const [row] = await db
        .update(requests)
        .set({ status, respondedAt: now.toISOString() })
        .where(and(eq(requests.id, id), eq(requests.status, 'pending'), isNull(requests.deletedAt)))
        .returning();
      return row === undefined ? ok(null) : toFriendRequest(row);
    } catch (error) {
      return err(toAppError('respond', error));
    }
  },

  async endBetween(a: string, b: string, now: Date): Promise<Result<void, AppError>> {
    try {
      await db
        .update(requests)
        .set({ deletedAt: now.toISOString() })
        .where(and(between(a, b), live()));
      return ok(undefined);
    } catch (error) {
      return err(toAppError('endBetween', error));
    }
  },

  async listPending(
    userId: string,
    direction: 'incoming' | 'outgoing',
  ): Promise<Result<FriendRequest[], AppError>> {
    try {
      const rows = await db
        .select()
        .from(requests)
        .where(
          and(
            eq(direction === 'incoming' ? requests.toUserId : requests.fromUserId, userId),
            eq(requests.status, 'pending'),
            isNull(requests.deletedAt),
          ),
        )
        .orderBy(desc(requests.createdAt), desc(requests.id));
      return toFriendRequests(rows);
    } catch (error) {
      return err(toAppError('listPending', error));
    }
  },

  async listFriends(userId: string): Promise<Result<FriendRequest[], AppError>> {
    try {
      const rows = await db
        .select()
        .from(requests)
        .where(
          and(
            or(eq(requests.fromUserId, userId), eq(requests.toUserId, userId)),
            eq(requests.status, 'accepted'),
            isNull(requests.deletedAt),
          ),
        );
      return toFriendRequests(rows);
    } catch (error) {
      return err(toAppError('listFriends', error));
    }
  },

  async suggestByMutualFriends(userId: string, limit: number): Promise<Result<PersonSuggestion[], AppError>> {
    try {
      // Every table is read through an index: `friend_requests_from_idx` and
      // `friend_requests_to_idx` (partial on `deleted_at is null`), `blocks_pkey`
      // for the asker's own blocks, `blocks_blocked_idx` for blocks against them,
      // `profiles_pkey` for the liveness check. The widest step is the friends of
      // at most MAX_FRIENDS_SCANNED friends; nothing scans a table. The partial
      // unique pair index is not usable here (its key is least/greatest of the two
      // columns), which is why the asker's rows are read once, into `excluded`.
      const rows = (await db.execute(sql`
        with my_friends as (
          select case when from_user_id = ${userId} then to_user_id else from_user_id end as friend_id
          from identity.friend_requests
          where (from_user_id = ${userId} or to_user_id = ${userId})
            and status = 'accepted' and deleted_at is null
          order by created_at desc, id desc
          limit ${MAX_FRIENDS_SCANNED}
        ),
        excluded as (
          select case when from_user_id = ${userId} then to_user_id else from_user_id end as other_id
          from identity.friend_requests
          where (from_user_id = ${userId} or to_user_id = ${userId})
            and status in ('pending', 'accepted') and deleted_at is null
          union
          select blocked_id from identity.blocks where blocker_id = ${userId} and deleted_at is null
          union
          select blocker_id from identity.blocks where blocked_id = ${userId} and deleted_at is null
        ),
        friends_of_friends as (
          select fr.to_user_id as candidate_id, mf.friend_id
          from my_friends mf
          join identity.friend_requests fr on fr.from_user_id = mf.friend_id
          where fr.status = 'accepted' and fr.deleted_at is null
          union all
          select fr.from_user_id as candidate_id, mf.friend_id
          from my_friends mf
          join identity.friend_requests fr on fr.to_user_id = mf.friend_id
          where fr.status = 'accepted' and fr.deleted_at is null
        )
        select f.candidate_id as user_id, count(distinct f.friend_id)::int as mutual_count
        from friends_of_friends f
        join identity.profiles p on p.id = f.candidate_id and p.deleted_at is null
        where f.candidate_id <> ${userId}
          and not exists (select 1 from excluded e where e.other_id = f.candidate_id)
        group by f.candidate_id
        order by mutual_count desc, f.candidate_id
        limit ${limit}
      `)) as unknown as { user_id: string; mutual_count: number }[];
      return ok(rows.map((row) => ({ userId: row.user_id, mutualCount: row.mutual_count })));
    } catch (error) {
      return err(toAppError('suggestByMutualFriends', error));
    }
  },
});
