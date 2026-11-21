import { sql } from 'drizzle-orm';
import { boolean, index, integer, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/**
 * notification's own table, as Drizzle sees it. **Hand-written, on
 * purpose** — same reasoning as identity's and chat's schema.ts: a generator
 * nobody re-runs is a hand-written file with a misleading comment on top.
 *
 * `supabase/migrations/` is the source of truth; `tests/integration/schema.test.ts`
 * is what keeps this file honest against it.
 *
 * No foreign keys and no CHECK constraints (D-104, D-105). `type` is a plain
 * `text` here and a parsed union in `internal/domain/`.
 *
 * `public.processed_events` lives in
 * `external-tables.ts`, not here — it is outside this schema, and the exact
 * column match below is for the tables of `notification`. Nothing is read from chat's
 * tables any more: `MessageSent` carries its recipients (D-129).
 */
export const notification = pgSchema('notification');

/** FR-8.1, FR-8.2 — one row per in-app notification. */
export const notifications = notification.table(
  'notifications',
  {
    id: uuid('id').primaryKey().notNull(), // UUID v7
    recipientId: uuid('recipient_id').notNull(), // identity.profiles.id; no FK (D-104)
    type: text('type').notNull(), // 'message' | 'reaction' — parsed in domain/
    conversationId: uuid('conversation_id').notNull(), // chat.conversations.id; no FK (D-104)
    messageId: uuid('message_id').notNull(), // chat.messages.id; no FK (D-104)
    actorId: uuid('actor_id').notNull(), // sender, or latest reactor; identity.profiles.id; no FK (D-104)
    preview: text('preview'),
    reaction: text('reaction'),
    coalesceCount: integer('coalesce_count').default(1).notNull(),
    readAt: timestamp('read_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    index('notifications_recipient_idx')
      .using('btree', table.recipientId, table.createdAt.desc())
      .where(sql`deleted_at is null`),
    // At most one *open* reaction notification per (recipient, message) — the
    // mechanism `upsertReactionNotification` depends on to stay correct when
    // two different `ReactionAdded` events for the same message race each
    // other across two concurrent Lambda invocations (see
    // notification-repository.ts). A real dependency, not a repeated rule
    // (D-105) — the application-level "is this within the window" decision
    // stays in domain/, this constraint only stops two rows existing at once.
    uniqueIndex('notifications_reaction_open_unique')
      .using('btree', table.recipientId, table.messageId)
      .where(sql`deleted_at is null and type = 'reaction'`),
  ],
);

/**
 * D-189, FR-8.5 — one row per installed app that can be sent a phone notification. `token` is
 * unique over **all** rows, soft-deleted included, because registering is an upsert by token.
 */
export const devices = notification.table(
  'devices',
  {
    id: uuid('id').primaryKey().notNull(), // UUID v7
    userId: uuid('user_id').notNull(), // identity.profiles.id; no FK (D-104)
    token: text('token').notNull(), // FCM registration token, or sha256 hex of the endpoint (webpush)
    platform: text('platform').notNull(), // 'android' — parsed in domain/device.ts
    appVersion: text('app_version'),
    provider: text('provider').default('fcm').notNull(), // 'fcm' | 'webpush' — parsed in domain/device.ts
    endpoint: text('endpoint'), // webpush: the push service URL
    p256dh: text('p256dh'), // webpush: the browser's ECDH public key, base64url
    auth: text('auth'), // webpush: the browser's auth secret, base64url
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    uniqueIndex('devices_token_unique').using('btree', table.token),
    uniqueIndex('devices_endpoint_unique').using('btree', table.endpoint),
    index('devices_user_idx')
      .using('btree', table.userId, table.lastSeenAt.desc())
      .where(sql`deleted_at is null`),
  ],
);

/**
 * D-193, FR-8.7 — what a person wants a phone notification for. One row per user who has changed
 * a setting; no row means `DEFAULT_PUSH_PREFERENCES` (domain). No SQL defaults: the code that
 * writes the row supplies every value, so the default is stated once.
 */
export const pushPreferences = notification.table('push_preferences', {
  userId: uuid('user_id').primaryKey().notNull(), // identity.profiles.id; no FK (D-104)
  messageEnabled: boolean('message_enabled').notNull(),
  mentionEnabled: boolean('mention_enabled').notNull(),
  socialEnabled: boolean('social_enabled').notNull(),
  reactionEnabled: boolean('reaction_enabled').notNull(),
  hideContent: boolean('hide_content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});
