import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import { withinCoalesceWindow } from '@notification/domain/coalesce-window.js';
import { NotificationType } from '@notification/domain/notification-type.js';
import type {
  MessageNotification,
  NotificationRepository,
  ReactionNotificationUpsert,
} from '@notification/application/ports.js';
import { notifications } from './schema.js';

/**
 * `notification.notifications` — the table this service owns.
 *
 * `type` distinguishes the shapes this table holds: a 'message' or 'mention' row
 * is written once per `MessageSent` fan-out (a mention replaces the message row
 * for the person named, FR-5.13); a 'reaction' row may be updated in
 * place while reactions keep coalescing into it (FR-8.2) — always through
 * `upsertReactionNotification`, never a bare insert.
 */
export const createNotificationRepository = (db: Database): NotificationRepository => ({
  async createMessageNotifications(rows: readonly MessageNotification[]): Promise<Result<void, AppError>> {
    if (rows.length === 0) return ok(undefined);
    try {
      await db.insert(notifications).values(
        rows.map((row) => ({
          id: row.id,
          recipientId: row.recipientId,
          type: row.type,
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

  async upsertReactionNotification(
    input: ReactionNotificationUpsert,
    windowMs: number,
  ): Promise<Result<void, AppError>> {
    try {
      await db.transaction(async (tx) => {
        // SQS may deliver two `ReactionAdded` events for the same message to
        // two concurrent Lambda invocations — different events, so
        // processed_events' (event_id, handler) key does not dedupe them.
        // An advisory lock scoped to (recipientId, messageId), released
        // automatically at the end of this transaction (`_xact_`, not the
        // session-scoped variant — required under Supavisor's transaction-mode
        // pooling, see platform/src/postgres/client.ts), serialises the two
        // invocations so the read-decide-write below is never split across
        // two concurrent transactions for the same pair.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${input.recipientId}), hashtext(${input.messageId}))`,
        );

        const [existing] = await tx
          .select({ id: notifications.id, updatedAt: notifications.updatedAt })
          .from(notifications)
          .where(
            and(
              eq(notifications.recipientId, input.recipientId),
              eq(notifications.messageId, input.messageId),
              eq(notifications.type, NotificationType.Reaction.value),
              isNull(notifications.deletedAt),
            ),
          )
          .orderBy(desc(notifications.updatedAt))
          .limit(1);

        if (
          existing !== undefined &&
          withinCoalesceWindow(new Date(existing.updatedAt), input.now, windowMs)
        ) {
          await tx
            .update(notifications)
            .set({
              actorId: input.reactorId,
              reaction: input.reaction,
              coalesceCount: sql`${notifications.coalesceCount} + 1`,
              updatedAt: input.now.toISOString(),
            })
            .where(eq(notifications.id, existing.id));
          return;
        }

        await tx.insert(notifications).values({
          id: input.id,
          recipientId: input.recipientId,
          type: NotificationType.Reaction.value,
          conversationId: input.conversationId,
          messageId: input.messageId,
          actorId: input.reactorId,
          reaction: input.reaction,
          coalesceCount: 1,
          createdAt: input.now.toISOString(),
          updatedAt: input.now.toISOString(),
        });
      });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('upsertReactionNotification', error));
    }
  },
});
