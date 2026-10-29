import { pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Tables this service uses but does not own. Since D-129 no other service's
 * data is read from the database — `MessageSent` carries its recipients —
 * so the only entry is the shared idempotency table.
 *
 * Deliberately **not** in `schema.ts`: `tests/integration/schema.test.ts`
 * holds that file to an exact column match against the database, which is
 * right for a table this service owns and wrong for one shared by every
 * consumer. Only the columns actually used are declared here, and
 * `external-tables.test.ts` checks only that they still exist.
 */

/**
 * `public.processed_events` — shared by every consumer of the event bus
 * (D-56), not owned by any one of them. Predates this service
 * (`supabase/migrations/20260921155714_bootstrap_schemas.sql`).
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
