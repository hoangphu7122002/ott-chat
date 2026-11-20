import {
  bigint,
  boolean,
  date,
  integer,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * analytics's tables, as Drizzle sees them. Hand-written, on purpose — see
 * `services/identity/internal/adapters/outbound/store/schema.ts` for why:
 * `supabase/migrations/` is the source of truth, this is a description of
 * what those migrations produce, and `tests/integration/schema.test.ts` is
 * what keeps the two from drifting apart unnoticed.
 *
 * No foreign keys, no CHECK constraints (D-104, D-105) — the database has
 * none. `analytics.daily_*` additionally has no foreign keys **by design**
 * (D-47): these are snapshots that must survive the deletion of what they
 * counted.
 */
export const analytics = pgSchema('analytics');

/** FR-6.1 messages per day per user · FR-6.3 distribution by content type · FR-6.5's other half. */
export const dailyUserActivity = analytics.table(
  'daily_user_activity',
  {
    day: date('day', { mode: 'string' }).notNull(),
    userId: uuid('user_id').notNull(), // no FK, deliberately (D-47)
    messagesSent: bigint('messages_sent', { mode: 'number' }).notNull().default(0),
    textCount: bigint('text_count', { mode: 'number' }).notNull().default(0),
    imageCount: bigint('image_count', { mode: 'number' }).notNull().default(0),
    videoCount: bigint('video_count', { mode: 'number' }).notNull().default(0),
    documentCount: bigint('document_count', { mode: 'number' }).notNull().default(0),
    audioCount: bigint('audio_count', { mode: 'number' }).notNull().default(0),
    pollCount: bigint('poll_count', { mode: 'number' }).notNull().default(0),
    reactionsGiven: bigint('reactions_given', { mode: 'number' }).notNull().default(0),
    // D-150 — from MessageSent.message; folded into the same upsert as the counts above.
    replyCount: bigint('reply_count', { mode: 'number' }).notNull().default(0),
    forwardCount: bigint('forward_count', { mode: 'number' }).notNull().default(0),
    mentionCount: bigint('mention_count', { mode: 'number' }).notNull().default(0),
    mediaBytes: bigint('media_bytes', { mode: 'number' }).notNull().default(0),
    // D-150 — messages sent per UTC hour of day: h00 = 00:00–00:59 UTC.
    h00: integer('h00').notNull().default(0),
    h01: integer('h01').notNull().default(0),
    h02: integer('h02').notNull().default(0),
    h03: integer('h03').notNull().default(0),
    h04: integer('h04').notNull().default(0),
    h05: integer('h05').notNull().default(0),
    h06: integer('h06').notNull().default(0),
    h07: integer('h07').notNull().default(0),
    h08: integer('h08').notNull().default(0),
    h09: integer('h09').notNull().default(0),
    h10: integer('h10').notNull().default(0),
    h11: integer('h11').notNull().default(0),
    h12: integer('h12').notNull().default(0),
    h13: integer('h13').notNull().default(0),
    h14: integer('h14').notNull().default(0),
    h15: integer('h15').notNull().default(0),
    h16: integer('h16').notNull().default(0),
    h17: integer('h17').notNull().default(0),
    h18: integer('h18').notNull().default(0),
    h19: integer('h19').notNull().default(0),
    h20: integer('h20').notNull().default(0),
    h21: integer('h21').notNull().default(0),
    h22: integer('h22').notNull().default(0),
    h23: integer('h23').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.userId], name: 'daily_user_activity_pkey' })],
);

/** D-150 — one user's messages in one conversation on one day. Erasure deletes a user's rows (D-147). */
export const dailyUserConversationActivity = analytics.table(
  'daily_user_conversation_activity',
  {
    userId: uuid('user_id').notNull(), // identity.profiles.id; no FK (D-104)
    day: date('day', { mode: 'string' }).notNull(),
    conversationId: uuid('conversation_id').notNull(), // chat.conversations.id; no FK (D-104)
    messagesSent: bigint('messages_sent', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.userId, table.day, table.conversationId],
      name: 'daily_user_conversation_activity_pkey',
    }),
  ],
);

/** D-150 — who is in a conversation, as UTC-day intervals; `toDay` null while still a member. */
export const conversationMembers = analytics.table(
  'conversation_members',
  {
    conversationId: uuid('conversation_id').notNull(), // chat.conversations.id; no FK (D-104)
    userId: uuid('user_id').notNull(), // identity.profiles.id; no FK (D-104)
    fromDay: date('from_day', { mode: 'string' }).notNull(),
    toDay: date('to_day', { mode: 'string' }),
  },
  (table) => [
    primaryKey({
      columns: [table.conversationId, table.userId, table.fromDay],
      name: 'conversation_members_pkey',
    }),
  ],
);

/** D-150 — the member list last applied per conversation, as a digest, newest-wins by `snapshotAt`. */
export const conversationMemberState = analytics.table('conversation_member_state', {
  conversationId: uuid('conversation_id').primaryKey(), // chat.conversations.id; no FK (D-104)
  membersDigest: text('members_digest').notNull(),
  snapshotAt: timestamp('snapshot_at', { withTimezone: true, mode: 'string' }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
});

/** D-150 — system-wide group membership churn per day (members who joined, members who left). */
export const dailyMembershipChurn = analytics.table('daily_membership_churn', {
  day: date('day', { mode: 'string' }).primaryKey(),
  membersJoined: bigint('members_joined', { mode: 'number' }).notNull().default(0),
  membersLeft: bigint('members_left', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
});

/** FR-6.4 — one conversation's message total for a day (T2 #59). */
export const dailyConversationActivity = analytics.table(
  'daily_conversation_activity',
  {
    day: date('day', { mode: 'string' }).notNull(),
    conversationId: uuid('conversation_id').notNull(), // chat.conversations.id; no FK (D-104)
    messagesSent: bigint('messages_sent', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.day, table.conversationId], name: 'daily_conversation_activity_pkey' }),
  ],
);

/** FR-6.5 — the reaction *code*, never the character (GLOSSARY.md "Reaction"). */
export const dailyReactions = analytics.table(
  'daily_reactions',
  {
    day: date('day', { mode: 'string' }).notNull(),
    reaction: text('reaction').notNull(),
    count: bigint('count', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.reaction], name: 'daily_reactions_pkey' })],
);

/**
 * `public.processed_events` — the SQS idempotency ledger every consumer
 * shares (D-56). Declared here too, the same way every consumer will: it is
 * `public`'s table, not analytics's, but Drizzle needs its own description to
 * query it, and the schema test below checks this copy against the live
 * database exactly like the others.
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

/**
 * analytics' own copy of the users it reports on (D-129) — fed by identity's
 * ProfileChanged and AdminChanged (D-130), replacing the reads of
 * `identity.profiles` and `identity.admins` this service made while it shared
 * their database. `email`, `displayName` and `createdAt` are null for a row an
 * AdminChanged created before its ProfileChanged arrived.
 */
export const users = analytics.table('users', {
  id: uuid('id').primaryKey(),
  email: text('email'),
  displayName: text('display_name'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  isAdmin: boolean('is_admin').notNull().default(false),
  profileAt: timestamp('profile_at', { withTimezone: true, mode: 'string' }),
  adminAt: timestamp('admin_at', { withTimezone: true, mode: 'string' }),
});

/** analytics' own copy of chat's conversations (D-129), fed by ConversationChanged. */
export const conversations = analytics.table('conversations', {
  id: uuid('id').primaryKey(),
  kind: text('kind').notNull(),
  name: text('name'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  sourceAt: timestamp('source_at', { withTimezone: true, mode: 'string' }).notNull(),
});
