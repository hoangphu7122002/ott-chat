import { pgSchema, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Read-only reference to a table this service does not own. A cross-schema
 * *read* is allowed (D-06: "a service writes only its own schema, **but may
 * read and join across**") — this is a plain SQL read via Drizzle, never an
 * import of another service's `internal/` code, so rule 4 stays intact.
 *
 * Deliberately **not** in `schema.ts`, same reasoning as
 * `services/notification/internal/adapters/outbound/store/external-tables.ts`
 * (read that file's docstring first): `tests/integration/schema.test.ts` holds
 * that file to an exact column match against the database, which is right for
 * a table this service owns and wrong for one it doesn't — this service has no
 * business asserting the *complete* shape of a table `identity` is free to
 * change. Only the columns `registrationsPerDay` actually queries are
 * declared here, and `external-tables.test.ts` checks only that they exist.
 */

/**
 * `identity.profiles` (FR-6.6, ticket #60). Only `id` and `created_at` —
 * `identity`'s own `services/identity/internal/adapters/outbound/store/schema.ts`
 * is the source of truth for the rest, including `deleted_at`.
 *
 * `deleted_at` is deliberately never declared, let alone filtered on, here:
 * `identity` soft-deletes (NFR-10), but a deleted account still registered on
 * the day it registered — that is history, and FR-6.6 counts it. Filtering by
 * `deleted_at is null` would be a judgement about what "new registrations"
 * means, made silently in a `WHERE` clause nobody reads instead of in the PR.
 */
const identity = pgSchema('identity');

export const profiles = identity.table('profiles', {
  id: uuid().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
});
