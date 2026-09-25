import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type {
  MessageNotification,
  NewReactionNotification,
  NotificationRepository,
  ReactionNotificationRecord,
} from '@notification/application/ports.js';
import { notifications } from './schema.js';

/**
 * `notification.notifications` — the table this service owns.
 *
 * `type` distinguishes the two shapes this table holds: a 'message' row is
 * written once per `MessageSent` fan-out; a 'reaction' row may be updated in
 * place while reactions keep coalescing into it (FR-8.2) — `mergeReactionNotification`
 * is that update, never a second insert.
 */
export const createNotificationRepository = (db: Database): NotificationRepository => ({
  async createMessageNotifications(rows: readonly MessageNotification[]): Promise<Result<void, AppError>> {
    if (rows.length === 0) return ok(undefined);
    try {
      await db.insert(notifications).values(
        rows.map((row) => ({
          id: row.id,
          recipientId: row.recipientId,
          type: 'message',
          conversationId: row.conversationId,
          messageId: row.messageId,
          actorId: row.senderId,
          preview: row.preview,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.createdAt.toISOString(),
        })),
      );
      return ok(undefined);
    } catch (error) {
      return err(toAppError('createMessageNotifications', error));
    }
  },

  async findLatestReactionNotification(
    recipientId: string,
    messageId: string,
  ): Promise<Result<ReactionNotificationRecord | undefined, AppError>> {
    try {
      const [row] = await db
        .select({ id: notifications.id, updatedAt: notifications.updatedAt })
        .from(notifications)
        .where(
          and(
            eq(notifications.recipientId, recipientId),
            eq(notifications.messageId, messageId),
            eq(notifications.type, 'reaction'),
            isNull(notifications.deletedAt),
          ),
        )
        .orderBy(desc(notifications.updatedAt))
        .limit(1);
      return ok(row === undefined ? undefined : { id: row.id, updatedAt: new Date(row.updatedAt) });
    } catch (error) {
      return err(toAppError('findLatestReactionNotification', error));
    }
  },

  async createReactionNotification(input: NewReactionNotification): Promise<Result<void, AppError>> {
    try {
      await db.insert(notifications).values({
        id: input.id,
        recipientId: input.recipientId,
        type: 'reaction',
        conversationId: input.conversationId,
        messageId: input.messageId,
        actorId: input.reactorId,
        reaction: input.reaction,
        coalesceCount: 1,
        createdAt: input.now.toISOString(),
        updatedAt: input.now.toISOString(),
      });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('createReactionNotification', error));
    }
  },

  async mergeReactionNotification(
    id: string,
    reactorId: string,
    reaction: string,
    now: Date,
  ): Promise<Result<void, AppError>> {
    try {
      await db
        .update(notifications)
        .set({
          actorId: reactorId,
          reaction,
          coalesceCount: sql`${notifications.coalesceCount} + 1`,
          updatedAt: now.toISOString(),
        })
        .where(eq(notifications.id, id));
      return ok(undefined);
    } catch (error) {
      return err(toAppError('mergeReactionNotification', error));
    }
  },
});
