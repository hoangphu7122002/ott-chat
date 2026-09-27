import { pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Read-only references to tables `chat` does not own. A cross-schema *read*
 * is allowed (D-06: a service writes only its own schema, "but may read and
 * join across") — a plain SQL read, never an import of identity's
 * `internal/`, so rule 4 holds. Kept out of `schema.ts` for the reason
 * analytics' own `external-tables.ts` gives: `schema.test.ts` holds that file
 * to an exact column match, which is right for a table chat owns and wrong
 * for one it merely reads. Only the columns actually queried are declared.
 */
const identity = pgSchema('identity');

/**
 * `identity.profiles` — the display name a member is shown by. Read at read
 * time, never copied into chat: FR-1.3 wants a renamed user renamed in every
 * conversation, and D-102 rejected the snapshot for exactly that reason.
 */
export const identityProfiles = identity.table('profiles', {
  id: uuid().notNull(),
  displayName: text('display_name').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});
