import { pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * `public.processed_events` — hand-written, describing what
 * `supabase/migrations/20260921155714_bootstrap_schemas.sql` already
 * created (D-56). Not moderation's own schema: it is the one table every
 * consumer of the event bus shares, sitting in `public` on purpose so the
 * migration only has to exist once. `tests/integration/schema.test.ts` keeps
 * this description honest against the live database, same as every other
 * service's `schema.ts`.
 *
 * `pgTable`, not `pgSchema('public').table(...)` — Drizzle's default schema
 * already resolves there, and this table has no schema prefix in Postgres.
 */
export const processedEvents = pgTable(
  'processed_events',
  {
    eventId: uuid('event_id').notNull(),
    handler: text('handler').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.handler], name: 'processed_events_pkey' })],
);
