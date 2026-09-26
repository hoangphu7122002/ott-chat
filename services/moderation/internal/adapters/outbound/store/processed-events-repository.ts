import { and, eq } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ProcessedEventsRepository } from '@moderation/application/ports.js';
import { processedEvents } from './schema.js';

/**
 * `onConflictDoNothing`, then check whether a row came back — the same shape
 * `MessageRepository.send` uses for its own idempotency key, applied here to
 * `(eventId, handler)` instead of `(conversationId, clientMsgId)` (D-56).
 */
export const createProcessedEventsRepository = (db: Database): ProcessedEventsRepository => ({
  async hasProcessed(eventId: string, handler: string): Promise<Result<boolean, AppError>> {
    try {
      const rows = await db
        .select({ eventId: processedEvents.eventId })
        .from(processedEvents)
        .where(and(eq(processedEvents.eventId, eventId), eq(processedEvents.handler, handler)))
        .limit(1);
      return ok(rows.length > 0);
    } catch (error) {
      return err(toAppError('hasProcessed', error));
    }
  },

  async markProcessed(eventId: string, handler: string): Promise<Result<boolean, AppError>> {
    try {
      const rows = await db
        .insert(processedEvents)
        .values({ eventId, handler })
        .onConflictDoNothing()
        .returning({ eventId: processedEvents.eventId });
      return ok(rows.length > 0);
    } catch (error) {
      return err(toAppError('markProcessed', error));
    }
  },
});
