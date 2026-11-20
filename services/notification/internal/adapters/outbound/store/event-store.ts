import { and, eq } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { EventStore } from '@notification/application/ports.js';
import { processedEvents } from './external-tables.js';

/**
 * `public.processed_events` — the insert-before-act half of D-56. `returning`
 * on an `ON CONFLICT DO NOTHING` insert is how a driver reports "nothing was
 * inserted" without a second round trip: an empty result means the row was
 * already there, i.e. some earlier delivery of this exact (event, handler)
 * pair already ran.
 */
export const createEventStore = (db: Database): EventStore => ({
  async claim(eventId: string, handler: string): Promise<Result<'claimed' | 'duplicate', AppError>> {
    try {
      const rows = await db
        .insert(processedEvents)
        .values({ eventId, handler })
        .onConflictDoNothing()
        .returning({ eventId: processedEvents.eventId });
      return ok(rows.length === 0 ? 'duplicate' : 'claimed');
    } catch (error) {
      return err(toAppError('claim', error));
    }
  },

  async has(eventId: string, handler: string): Promise<Result<boolean, AppError>> {
    try {
      const rows = await db
        .select({ eventId: processedEvents.eventId })
        .from(processedEvents)
        .where(and(eq(processedEvents.eventId, eventId), eq(processedEvents.handler, handler)))
        .limit(1);
      return ok(rows.length > 0);
    } catch (error) {
      return err(toAppError('has', error));
    }
  },
});
