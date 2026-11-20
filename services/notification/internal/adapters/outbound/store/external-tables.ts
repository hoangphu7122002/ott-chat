import { pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Tables this service uses that are not in its `notification` schema. Since
 * D-129 no other service's data is read from the database — `MessageSent`
 * carries its recipients — so the only entry is the idempotency table.
 *
 * Deliberately **not** in `schema.ts`: `tests/integration/schema.test.ts`
 * holds that file to an exact column match against the database, which is
 * right for a table this service owns and wrong for one shared by every
 * consumer. Only the columns actually used are declared here, and
 * `external-tables.test.ts` checks only that they still exist.
 */

/**
 * `public.processed_events` — the idempotency table every consumer of the
 * event bus keeps in its own database (D-56). Not in this service's schema, so
 * not in `schema.ts`. Since D-184 notification's own database creates it
 * (`20261120140000_notification_processed_events.sql`), as analytics' does.
 */
export const processedEvents = pgTable(
  'processed_events',
  {
    eventId: uuid('event_id').notNull(),
    handler: text('handler').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.handler] })],
);
