import { sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import { dayOf } from '@analytics/domain/day.js';
import { contentCountColumnFor, type ContentCountColumn } from '@analytics/domain/message-kind.js';
import type { AnalyticsWriter } from '@analytics/application/ports.js';
import { HANDLER } from '@analytics/application/ports.js';
import { dailyConversationActivity, dailyReactions, dailyUserActivity, processedEvents } from './schema.js';

/**
 * The claim and every increment an event implies run inside **one**
 * `db.transaction`, which is what makes `apply` a single atomic step rather
 * than the claim-then-write sequence `ports.ts` warns against: if any
 * statement here throws, Postgres rolls the whole transaction back —
 * including the claim insert — so a redelivered event is retried in full
 * rather than seen as `'duplicate'` with one of its effects missing.
 */
export const createAnalyticsWriter = (db: Database): AnalyticsWriter => ({
  async apply(event: ChatEvent): Promise<Result<'applied' | 'duplicate', AppError>> {
    try {
      return await db.transaction(async (tx) => {
        const claimed = await tx
          .insert(processedEvents)
          .values({ eventId: event.eventId, handler: HANDLER })
          .onConflictDoNothing()
          .returning({ eventId: processedEvents.eventId });
        if (claimed.length === 0) return ok('duplicate' as const);

        const day = dayOf(event.occurredAt);

        const bumpUserActivity = async (
          userId: string,
          column: ContentCountColumn | undefined,
        ): Promise<void> => {
          switch (column) {
            case 'textCount':
              await tx
                .insert(dailyUserActivity)
                .values({ day, userId, messagesSent: 1, textCount: 1 })
                .onConflictDoUpdate({
                  target: [dailyUserActivity.day, dailyUserActivity.userId],
                  set: {
                    messagesSent: sql`${dailyUserActivity.messagesSent} + 1`,
                    textCount: sql`${dailyUserActivity.textCount} + 1`,
                    updatedAt: sql`now()`,
                  },
                });
              return;
            case 'imageCount':
              await tx
                .insert(dailyUserActivity)
                .values({ day, userId, messagesSent: 1, imageCount: 1 })
                .onConflictDoUpdate({
                  target: [dailyUserActivity.day, dailyUserActivity.userId],
                  set: {
                    messagesSent: sql`${dailyUserActivity.messagesSent} + 1`,
                    imageCount: sql`${dailyUserActivity.imageCount} + 1`,
                    updatedAt: sql`now()`,
                  },
                });
              return;
            case 'videoCount':
              await tx
                .insert(dailyUserActivity)
                .values({ day, userId, messagesSent: 1, videoCount: 1 })
                .onConflictDoUpdate({
                  target: [dailyUserActivity.day, dailyUserActivity.userId],
                  set: {
                    messagesSent: sql`${dailyUserActivity.messagesSent} + 1`,
                    videoCount: sql`${dailyUserActivity.videoCount} + 1`,
                    updatedAt: sql`now()`,
                  },
                });
              return;
            case 'documentCount':
              await tx
                .insert(dailyUserActivity)
                .values({ day, userId, messagesSent: 1, documentCount: 1 })
                .onConflictDoUpdate({
                  target: [dailyUserActivity.day, dailyUserActivity.userId],
                  set: {
                    messagesSent: sql`${dailyUserActivity.messagesSent} + 1`,
                    documentCount: sql`${dailyUserActivity.documentCount} + 1`,
                    updatedAt: sql`now()`,
                  },
                });
              return;
            case undefined:
              await tx
                .insert(dailyUserActivity)
                .values({ day, userId, reactionsGiven: 1 })
                .onConflictDoUpdate({
                  target: [dailyUserActivity.day, dailyUserActivity.userId],
                  set: {
                    reactionsGiven: sql`${dailyUserActivity.reactionsGiven} + 1`,
                    updatedAt: sql`now()`,
                  },
                });
              return;
          }
        };

        if (event.type === 'MessageSent') {
          await bumpUserActivity(event.senderId, contentCountColumnFor(event.kind));
          // FR-6.4, same transaction as the bump above — the claim already
          // taken this call covers this write too, so a replay leaves this
          // table unchanged exactly the way ports.ts requires (FR-6.7).
          await tx
            .insert(dailyConversationActivity)
            .values({ day, conversationId: event.conversationId, messagesSent: 1 })
            .onConflictDoUpdate({
              target: [dailyConversationActivity.day, dailyConversationActivity.conversationId],
              set: {
                messagesSent: sql`${dailyConversationActivity.messagesSent} + 1`,
                updatedAt: sql`now()`,
              },
            });
        } else if (event.type === 'ReactionAdded') {
          // `ReactionRemoved` deliberately falls through both branches and
          // touches nothing. FR-6.5 counts reactions given; taking one back
          // is not one, and counting it produced a `daily_reactions` row keyed
          // on the empty string in dev (release #8 found three).
          await bumpUserActivity(event.reactorId, undefined);
          await tx
            .insert(dailyReactions)
            .values({ day, reaction: event.reaction, count: 1 })
            .onConflictDoUpdate({
              target: [dailyReactions.day, dailyReactions.reaction],
              set: { count: sql`${dailyReactions.count} + 1`, updatedAt: sql`now()` },
            });
        }

        return ok('applied' as const);
      });
    } catch (error) {
      return err(toAppError('apply', error));
    }
  },
});
