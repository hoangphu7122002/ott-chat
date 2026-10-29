import { pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { EventStore } from '@realtime/application/ports.js';

/**
 * `public.processed_events` — shared by every consumer of the event bus
 * (D-56). `realtime` owns no schema of its own and, since D-129, reads no
 * other service's tables: everything it fans out is carried by the event.
 */
const processedEvents = pgTable(
  'processed_events',
  {
    eventId: uuid('event_id').notNull(),
    handler: text('handler').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.handler] })],
);

/**
 * `public.processed_events` — the insert-before-act half of D-56, identical
 * in shape to `notification`'s and `analytics`'s own copies: each consumer
 * claims under its own `handler` name, so the same event can be — and is —
 * processed once by each of them.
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
});
