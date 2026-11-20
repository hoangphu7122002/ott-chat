import { sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { DirectoryEvent, DirectoryWriter } from '@chat/application/ports.js';
import { blocks, friendships, users } from './schema.js';

/**
 * `DirectoryWriter` over `chat.users`, `chat.blocks` and `chat.friendships` (D-129, D-159).
 *
 * Each upsert updates only when the incoming snapshot is newer than the one
 * held (`setWhere`), so applying the same snapshot twice, or an older one after
 * a newer, changes nothing — no `processed_events` claim needed. A user row has
 * two clocks because two event streams write it.
 */
export const createDirectoryWriter = (db: Database): DirectoryWriter => ({
  async apply(event: DirectoryEvent): Promise<Result<'applied' | 'stale', AppError>> {
    try {
      let written: readonly unknown[];
      switch (event.type) {
        case 'ProfileChanged':
          written = await db
            .insert(users)
            .values({
              id: event.userId,
              displayName: event.displayName,
              avatarUrl: event.avatarUrl,
              showReadReceipts: event.showReadReceipts ?? true,
              showLastSeen: event.showLastSeen ?? true,
              profileAt: event.occurredAt,
            })
            .onConflictDoUpdate({
              target: users.id,
              set: {
                displayName: event.displayName,
                avatarUrl: event.avatarUrl,
                showReadReceipts: event.showReadReceipts ?? true,
                showLastSeen: event.showLastSeen ?? true,
                profileAt: event.occurredAt,
              },
              setWhere: sql`${users.profileAt} is null or ${users.profileAt} < ${event.occurredAt}`,
            })
            .returning({ id: users.id });
          break;
        case 'AdminChanged':
          written = await db
            .insert(users)
            .values({ id: event.userId, isAdmin: event.isAdmin, adminAt: event.occurredAt })
            .onConflictDoUpdate({
              target: users.id,
              set: { isAdmin: event.isAdmin, adminAt: event.occurredAt },
              setWhere: sql`${users.adminAt} is null or ${users.adminAt} < ${event.occurredAt}`,
            })
            .returning({ id: users.id });
          break;
        case 'BlockChanged':
          written = await db
            .insert(blocks)
            .values({
              blockerId: event.blockerId,
              blockedId: event.blockedId,
              deletedAt: event.deletedAt,
              sourceAt: event.occurredAt,
            })
            .onConflictDoUpdate({
              target: [blocks.blockerId, blocks.blockedId],
              set: { deletedAt: event.deletedAt, sourceAt: event.occurredAt },
              setWhere: sql`${blocks.sourceAt} < ${event.occurredAt}`,
            })
            .returning({ blockerId: blocks.blockerId });
          break;
        case 'FriendshipChanged':
          written = await db
            .insert(friendships)
            .values({
              requestId: event.requestId,
              fromUserId: event.fromUserId,
              toUserId: event.toUserId,
              status: event.status,
              deletedAt: event.deletedAt,
              sourceAt: event.occurredAt,
            })
            .onConflictDoUpdate({
              target: friendships.requestId,
              set: { status: event.status, deletedAt: event.deletedAt, sourceAt: event.occurredAt },
              setWhere: sql`${friendships.sourceAt} < ${event.occurredAt}`,
            })
            .returning({ requestId: friendships.requestId });
          break;
      }
      return ok(written.length > 0 ? 'applied' : 'stale');
    } catch (error) {
      return err(toAppError('directory.apply', error));
    }
  },
});
