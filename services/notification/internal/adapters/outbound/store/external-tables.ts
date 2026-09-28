import { pgSchema, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Read-only references to tables this service does not own. A cross-schema
 * *read* is allowed (D-06: "a service writes only its own schema, but may
 * read and join across") — this is a plain SQL read via Drizzle, never an
 * import of another service's `internal/` code, so rule 4 stays intact.
 *
 * Deliberately **not** in `schema.ts`: `tests/integration/schema.test.ts`
 * holds that file to an exact column match against the database, which is
 * right for a table this service owns and wrong for one it doesn't — this
 * service has no business asserting the *complete* shape of a table another
 * service is free to change. Only the columns actually queried are declared
 * here, and `external-tables.test.ts` checks only that they still exist.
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

/**
 * `chat.conversation_members` — chat owns this table; this service only
 * reads `conversationId`, `userId` and `deletedAt` to resolve `MessageSent`
 * recipients (the event itself carries none). Chat's own
 * `services/chat/internal/adapters/outbound/store/schema.ts` is the source
 * of truth for the rest of this table's shape.
 */
const chat = pgSchema('chat');

export const chatConversationMembers = chat.table('conversation_members', {
  conversationId: uuid('conversation_id').notNull(),
  userId: uuid('user_id').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});
