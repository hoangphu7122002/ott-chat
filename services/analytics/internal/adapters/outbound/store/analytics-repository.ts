import { sql } from 'drizzle-orm';
import { ok, err, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ContentCountColumn } from '@analytics/domain/message-kind.js';
import type { AnalyticsRepository } from '@analytics/application/ports.js';
import { dailyReactions, dailyUserActivity } from './schema.js';

/**
 * Every method is `INSERT ... ON CONFLICT DO UPDATE SET x = x + 1`: the row
 * for a `(day, key)` either does not exist yet (insert the first count) or
 * does (add one to what is there). This makes each call safe to run
 * concurrently with itself — it does **not** make a call idempotent on its
 * own, which is why the use case gates every call behind `ProcessedEvents.claim`
 * (FR-6.7 would not hold otherwise: calling this twice for the same event
 * would add twice, on purpose, because that is what an increment does).
 */
export const createAnalyticsRepository = (db: Database): AnalyticsRepository => {
  const bumpUserActivity = async (
    day: string,
    userId: string,
    column: ContentCountColumn | undefined,
  ): Promise<Result<void, AppError>> => {
    try {
      switch (column) {
        case 'textCount':
          await db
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
          break;
        case 'imageCount':
          await db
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
          break;
        case 'videoCount':
          await db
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
          break;
        case 'documentCount':
          await db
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
          break;
        case undefined:
          await db
            .insert(dailyUserActivity)
            .values({ day, userId, reactionsGiven: 1 })
            .onConflictDoUpdate({
              target: [dailyUserActivity.day, dailyUserActivity.userId],
              set: { reactionsGiven: sql`${dailyUserActivity.reactionsGiven} + 1`, updatedAt: sql`now()` },
            });
          break;
      }
      return ok(undefined);
    } catch (error) {
      return err(toAppError('bumpUserActivity', error));
    }
  };

  return {
    incrementUserActivity: (day, userId, column) => bumpUserActivity(day, userId, column),

    incrementReactionsGiven: (day, userId) => bumpUserActivity(day, userId, undefined),

    async incrementReactionCount(day: string, reaction: string): Promise<Result<void, AppError>> {
      try {
        await db
          .insert(dailyReactions)
          .values({ day, reaction, count: 1 })
          .onConflictDoUpdate({
            target: [dailyReactions.day, dailyReactions.reaction],
            set: { count: sql`${dailyReactions.count} + 1`, updatedAt: sql`now()` },
          });
        return ok(undefined);
      } catch (error) {
        return err(toAppError('incrementReactionCount', error));
      }
    },
  };
};
