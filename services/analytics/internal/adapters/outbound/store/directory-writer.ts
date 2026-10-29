import { sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { DirectoryEvent, DirectoryWriter } from '@analytics/application/ports.js';
import { conversations, users } from './schema.js';

/**
 * `DirectoryWriter` over `analytics.users` and `analytics.conversations`.
 *
 * Each upsert updates only when the incoming snapshot is newer than the one
 * held (`setWhere`), so no `processed_events` claim is needed: applying the
 * same snapshot twice, or an older one after a newer, changes nothing.
 *
 * A user row has two clocks because two event streams write it. A profile
 * change must not be refused because an admin change happened later.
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
              email: event.email,
              displayName: event.displayName,
              createdAt: event.createdAt,
              deletedAt: event.deletedAt,
              profileAt: event.occurredAt,
            })
            .onConflictDoUpdate({
              target: users.id,
              set: {
                email: event.email,
                displayName: event.displayName,
                createdAt: event.createdAt,
                deletedAt: event.deletedAt,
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
        case 'ConversationChanged':
          written = await db
            .insert(conversations)
            .values({
              id: event.conversationId,
              kind: event.kind,
              name: event.name,
              createdAt: event.createdAt,
              deletedAt: event.deletedAt,
              sourceAt: event.occurredAt,
            })
            .onConflictDoUpdate({
              target: conversations.id,
              set: {
                kind: event.kind,
                name: event.name,
                deletedAt: event.deletedAt,
                sourceAt: event.occurredAt,
              },
              setWhere: sql`${conversations.sourceAt} < ${event.occurredAt}`,
            })
            .returning({ id: conversations.id });
          break;
      }
      return ok(written.length > 0 ? 'applied' : 'stale');
    } catch (error) {
      return err(toAppError('directory.apply', error));
    }
  },
});
