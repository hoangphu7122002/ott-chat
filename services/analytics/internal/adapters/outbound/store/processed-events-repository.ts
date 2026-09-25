import { ok, err, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ProcessedEvents } from '@analytics/application/ports.js';
import { processedEvents } from './schema.js';

/**
 * `ON CONFLICT DO NOTHING` is the whole implementation: a row lands only the
 * first time `(event_id, handler)` is inserted, and `.returning()` is empty on
 * every attempt after that — which is exactly "have I already done this"
 * (D-56, NFR-5).
 */
export const createProcessedEventsRepository = (db: Database): ProcessedEvents => ({
  async claim(eventId: string, handler: string): Promise<Result<boolean, AppError>> {
    try {
      const inserted = await db
        .insert(processedEvents)
        .values({ eventId, handler })
        .onConflictDoNothing()
        .returning({ eventId: processedEvents.eventId });
      return ok(inserted.length > 0);
    } catch (error) {
      return err(toAppError('claim', error));
    }
  },
});
