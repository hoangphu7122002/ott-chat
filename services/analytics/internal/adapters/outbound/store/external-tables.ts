import { pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Read-only references to tables this service does not own. A cross-schema
 * *read* is allowed (D-06: "a service writes only its own schema, but may
 * read and join across") — this is a plain SQL read via Drizzle, never an
 * import of another service's `internal/` code, so rule 4 stays intact.
 *
 * Deliberately **not** in `schema.ts`: `tests/integration/schema.test.ts`
 * holds that file to an exact column match against the database, which is
 * right for a table this service owns and wrong for one it doesn't. Only the
 * columns actually queried are declared here, and `external-tables.test.ts`
 * checks only that they still exist. Copied from
 * `services/notification/internal/adapters/outbound/store/external-tables.ts`
 * — same rationale, same shape, a different table.
 */

/**
 * `chat.conversations` — chat owns this table. `topGroups` (FR-6.4) reads
 * `id` to join against `analytics.daily_conversation_activity`, `name` to
 * label the chart, `kind` to keep a direct conversation (whose `name` is
 * always `null`) out of "most active groups", and `deletedAt` because every
 * query here filters it (NFR-10). Chat's own
 * `services/chat/internal/adapters/outbound/store/schema.ts` is the source
 * of truth for the rest of this table's shape.
 */
const chat = pgSchema('chat');

export const chatConversations = chat.table('conversations', {
  id: uuid().notNull(),
  kind: text().notNull(),
  name: text(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});
