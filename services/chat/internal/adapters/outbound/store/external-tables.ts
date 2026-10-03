import { pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Read-only references to tables this service does not own. A cross-schema
 * *read* is allowed (AGENTS rule 6, D-06: "a service writes only its own
 * schema, **but may read and join across**") — this is a plain SQL read via
 * Drizzle, never an import of another service's `internal/` code, so rule 17
 * stays intact. There are no foreign keys anywhere (D-104), and a join needs
 * none.
 *
 * Same shape and same rationale as
 * `services/analytics/internal/adapters/outbound/store/external-tables.ts` and
 * `services/notification/.../external-tables.ts`: deliberately **not** in
 * `schema.ts`, because `tests/integration/schema.test.ts` holds that file to an
 * exact column match, which is right for a table this service owns and wrong
 * for one it does not. Only the columns actually queried are declared here, and
 * `tests/integration/external-tables.test.ts` checks only that they still
 * exist.
 *
 * This is the one place that says what `chat` reads from outside its own
 * schema, and that list being in one file is what makes it reviewable.
 */

/**
 * `identity.profiles` — identity owns this table. Chat reads `display_name`
 * because every id it hands the client is a UUID and no name travels with it:
 * a group thread cannot label who spoke, a direct conversation cannot be
 * titled, and an avatar has no initials to draw (T10).
 * `services/identity/internal/adapters/outbound/store/schema.ts` is the source
 * of truth for the rest of this table's shape.
 *
 * Read at **read time**, never copied into `chat`: FR-1.3 wants a renamed user
 * renamed in every conversation at once, and D-102 rejected the snapshot for
 * exactly that reason.
 *
 * **`deleted_at` is deliberately not declared, and therefore never filtered
 * on.** What keeps a reference resolvable in this system is that nothing is
 * ever hard-deleted (AGENTS rule 6, NFR-10) — so the soft delete is precisely
 * what lets a name still resolve after the account behind it is gone. A member
 * who left, or whose profile was deleted, still sent the messages they sent,
 * and those messages must not lose their name. Filtering `deleted_at is null`
 * here would throw away the only reason the row was kept.
 *
 * This differs from how chat filters its *own* tables, which always exclude
 * soft-deleted rows. The two are not inconsistent: a deleted conversation must
 * not appear in a list *now*, while a deleted account's name is a fact about
 * history that a rendered message still depends on.
 */
const identity = pgSchema('identity');

export const profiles = identity.table('profiles', {
  id: uuid('id').notNull(),
  displayName: text('display_name').notNull(),
  /** D-122 — the public URL of their picture, or null. */
  avatarUrl: text('avatar_url'),
});

/**
 * `identity.blocks` — D-120. Read at send time, never copied into chat: a
 * block must hold on the very next send, and a copy can lag (D-120
 * "Considered"). A soft-deleted row is an unblock.
 */
export const blocks = identity.table('blocks', {
  blockerId: uuid('blocker_id').notNull(),
  blockedId: uuid('blocked_id').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});

/**
 * `identity.admins` (D-125, D-126) — who may use the admin app. `isAdmin` reads
 * one row by `user_id` and requires `deleted_at is null`; a revoked admin is a
 * row with `deleted_at` set. Written by hand, never by this service.
 */
export const admins = identity.table('admins', {
  userId: uuid('user_id').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});
