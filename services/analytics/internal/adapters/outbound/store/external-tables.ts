import { pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Read-only references to tables this service does not own. A cross-schema
 * *read* is allowed (D-06: "a service writes only its own schema, **but may
 * read and join across**") — this is a plain SQL read via Drizzle, never an
 * import of another service's `internal/` code, so rule 4 stays intact.
 *
 * Deliberately **not** in `schema.ts`: `tests/integration/schema.test.ts`
 * holds that file to an exact column match against the database, which is
 * right for a table this service owns and wrong for one it doesn't — this
 * service has no business asserting the *complete* shape of a table another
 * service is free to change. Only the columns actually queried are declared
 * here, and `external-tables.test.ts` checks only that they still exist. Same
 * rationale and shape as
 * `services/notification/internal/adapters/outbound/store/external-tables.ts`.
 *
 * Two tables, added by two tickets that each wrote this file believing it was
 * theirs (#59 and #60). They belong together: this is the one place that says
 * what `analytics` reads from outside its own schema, and that list being in
 * one file is what makes it reviewable.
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
  id: uuid('id').notNull(),
  kind: text('kind').notNull(),
  name: text('name'),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});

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
 *
 * Note this differs from `chatConversations` above, which *does* declare and
 * filter `deletedAt`. The two are not inconsistent: a deleted conversation
 * should not appear in a ranking of active groups *now*, while a deleted
 * account's registration is a fact about a day in the past.
 */
const identity = pgSchema('identity');

export const profiles = identity.table('profiles', {
  id: uuid('id').notNull(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});

/**
 * `identity.admins` (D-125) — who may use the admin app. `isAdmin` reads one
 * row by `user_id` and requires `deleted_at is null`; a revoked admin is a row
 * with `deleted_at` set. Rows are written by hand, never by this service.
 *
 * `profiles.deletedAt` above is declared for `activityByUser` (a deleted
 * account is not listed among current users). `registrationsPerDay` still
 * never filters it — see the note on `profiles`.
 */
export const admins = identity.table('admins', {
  userId: uuid('user_id').notNull(),
  email: text('email').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});
