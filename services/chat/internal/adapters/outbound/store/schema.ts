import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * chat's tables, as Drizzle sees them. **Hand-written, on purpose** — see the
 * same note in identity's schema for why the generator was removed.
 *
 * `supabase/migrations/` is the source of truth; this is a description of what
 * those migrations produce, in the shape Drizzle needs to build a query. It can
 * be wrong, which is what `tests/integration/schema.test.ts` exists to catch.
 *
 * No foreign keys and no CHECK constraints, because the database has none
 * (D-104, D-105). `kind` is a plain `text` here and a parsed union in
 * `internal/domain/` — that is now the only place the list lives.
 */
export const chat = pgSchema('chat');

/** FR-2, FR-4. A direct conversation is unique per pair; a group has a name and an owner. */
export const conversations = chat.table(
  'conversations',
  {
    id: uuid('id').primaryKey().notNull(), // UUID v7 — time-sortable
    kind: text('kind').notNull(), // 'direct' | 'group' — parsed in domain/conversation-kind.ts
    name: text('name'),
    avatarUrl: text('avatar_url'),
    ownerId: uuid('owner_id'), // identity.profiles.id; no FK (D-104)
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),

    // Denormalised last-message summary, maintained by a trigger so the
    // conversation list is one query rather than one per conversation.
    lastMessageSeq: bigint('last_message_seq', { mode: 'number' }),
    lastMessagePreview: text('last_message_preview'),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true, mode: 'string' }),

    // least(a,b):greatest(a,b), so (An,Bình) and (Bình,An) collide.
    directKey: text('direct_key'),

    /** chat.messages.id of the message pinned in the thread, or null. No FK (D-104). */
    pinnedMessageId: uuid('pinned_message_id'),
  },
  (table) => [
    // Not a rule the code repeats — the mechanism that makes "open a direct
    // conversation" idempotent (D-105).
    unique('conversations_direct_key_key').on(table.directKey),
  ],
);

/** FR-2.3 … FR-2.7. Chat owns membership itself: authorisation must never read replicated data (D-49). */
export const conversationMembers = chat.table(
  'conversation_members',
  {
    conversationId: uuid('conversation_id').notNull(),
    userId: uuid('user_id').notNull(), // identity.profiles.id; no FK (D-104)
    role: text('role').default('member').notNull(), // 'owner' | 'member' — parsed in domain/member-role.ts

    /** FR-2.3 — a new member sees nothing said before this. */
    joinedAtSeq: bigint('joined_at_seq', { mode: 'number' }).default(0).notNull(),
    /** FR-3.7 — delivery and read state. Nothing writes these yet. */
    lastDeliveredSeq: bigint('last_delivered_seq', { mode: 'number' }).default(0).notNull(),
    lastReadSeq: bigint('last_read_seq', { mode: 'number' }).default(0).notNull(),

    joinedAt: timestamp('joined_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }), // left or removed

    /** This member's own pin and mute of the conversation in their list. */
    pinnedAt: timestamp('pinned_at', { withTimezone: true, mode: 'string' }),
    mutedAt: timestamp('muted_at', { withTimezone: true, mode: 'string' }),
    /** FR-2.11 — archived in this member's list; effective only while no message is newer than `archivedAtSeq`. */
    archivedAt: timestamp('archived_at', { withTimezone: true, mode: 'string' }),
    archivedAtSeq: bigint('archived_at_seq', { mode: 'number' }),
    /** FR-2.11 — marked unread by hand; cleared when the thread is opened. */
    markedUnreadAt: timestamp('marked_unread_at', { withTimezone: true, mode: 'string' }),

    /** BUG-010 — the member deleted the thread from their own list (not `deletedAt`: still a member). */
    hiddenAt: timestamp('hidden_at', { withTimezone: true, mode: 'string' }),
    /** BUG-010 — history at or below this is gone for this member; their floor is `greatest(joinedAtSeq, this)`. */
    clearedBeforeSeq: bigint('cleared_before_seq', { mode: 'number' }).default(0).notNull(),

    /** D-163 — the head when this member left or was removed; they read up to it, read-only. Null while in. */
    leftAtSeq: bigint('left_at_seq', { mode: 'number' }),

    /** D-176 — the owner who removed this member; null if they left themselves or are in. Cleared when added back. */
    removedBy: uuid('removed_by'),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.userId], name: 'conversation_members_pkey' }),
    // "every conversation this user is in" — the conversation list's driving query.
    index('conversation_members_user_idx')
      .using('btree', table.userId)
      .where(sql`deleted_at is null`),
    // D-163 — "threads this user is out of but may still read".
    index('conversation_members_former_user_idx')
      .using('btree', table.userId)
      .where(sql`deleted_at is not null and left_at_seq is not null`),
  ],
);

/** FR-3, FR-5. */
export const messages = chat.table(
  'messages',
  {
    id: uuid('id').primaryKey().notNull(), // UUID v7
    conversationId: uuid('conversation_id').notNull(),
    senderId: uuid('sender_id').notNull(), // identity.profiles.id; no FK (D-104)
    kind: text('kind').notNull(), // parsed in domain/message-kind.ts
    body: text('body'),
    mediaKey: text('media_key'), // S3 object key (FR-5.2 … 5.4)
    mediaMeta: jsonb('media_meta'),
    /** D-121 — what happened to the group, set exactly when `kind` is `system`. */
    systemEvent: jsonb('system_event'),

    /**
     * FR-3.3 — the server assigns order; the client sorts by this and never by
     * arrival or timestamp. `generated always as identity`, so nothing may set it.
     */
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity({ name: 'chat.messages_seq_seq' }),

    /** FR-3.8 — the client generates this before sending, so a retry is safe. */
    clientMsgId: uuid('client_msg_id').notNull(),
    replyToId: uuid('reply_to_id'), // FR-5.7
    /** chat.messages.id of the ORIGINAL when this message was forwarded; no FK (D-104). */
    forwardedFromId: uuid('forwarded_from_id'),

    retractedAt: timestamp('retracted_at', { withTimezone: true, mode: 'string' }),
    retractedBy: uuid('retracted_by'),
    retractedReason: text('retracted_reason'),

    /**
     * FR-9.3 — bumped from the `seq` sequence by triggers whenever a reader-
     * visible part of the message changes (retraction, a reaction), so
     * `greatest(seq, changed_seq)` is one sync cursor for new and changed.
     */
    changedSeq: bigint('changed_seq', { mode: 'number' }),

    /** FR-5.12 — when the sender last changed the body; null = never edited. */
    editedAt: timestamp('edited_at', { withTimezone: true, mode: 'string' }),
    /**
     * FR-5.13 — `[{ userId, start, length }]`, as the sender picked them; null =
     * nobody mentioned. `userId` is identity.profiles.id; no FK (D-104).
     */
    mentions: jsonb('mentions'),

    /**
     * FR-5.17 — `{ options: [{ id, text }], multiple, anonymous, closesAt }` for a
     * `poll`; null for every other kind. Immutable after insert.
     */
    poll: jsonb('poll'),
    /** FR-5.17 — when the creator closed the poll by hand; null = not. */
    pollClosedAt: timestamp('poll_closed_at', { withTimezone: true, mode: 'string' }),

    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    // What makes a resend return the existing message instead of creating a
    // second one (D-08). A mechanism, not a rule — so it stays (D-105).
    unique('messages_client_id_unique').on(table.conversationId, table.clientMsgId),
    unique('messages_seq_unique').on(table.seq),

    // History reads backwards from a cursor (FR-3.2, NFR-2) — never OFFSET.
    index('messages_conversation_seq_idx')
      .using('btree', table.conversationId, table.seq.desc())
      .where(sql`deleted_at is null`),
    // FR-9.3 — GET /v1/sync?since=<seq>, cheap because seq is globally monotonic.
    index('messages_seq_idx')
      .using('btree', table.seq)
      .where(sql`deleted_at is null`),
  ],
);

/** FR-5.5 — one reaction per person per message, so tapping again is an update. */
export const reactions = chat.table(
  'reactions',
  {
    messageId: uuid('message_id').notNull(),
    userId: uuid('user_id').notNull(),
    /** The CODE ('heart'), never the character — an emoji cannot be counted by type (FR-6.5). */
    reaction: text('reaction').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.messageId, table.userId], name: 'reactions_pkey' })],
);

/**
 * FR-5.17 — one row per (poll, voter, option). Single choice is not a key on
 * `(message_id, voter_id)` — it is the vote use case (D-105) — so the primary key
 * is the whole triple, and what it guarantees is idempotence: voting for an
 * option you already hold is the same row. `deleted_at` is set when a vote is
 * withdrawn or changed and cleared by a re-vote.
 */
export const pollVotes = chat.table(
  'poll_votes',
  {
    messageId: uuid('message_id').notNull(), // chat.messages.id of the poll; no FK (D-104)
    voterId: uuid('voter_id').notNull(), // identity.profiles.id; no FK (D-104)
    optionId: text('option_id').notNull(), // poll.options[].id
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.voterId, table.optionId], name: 'poll_votes_pkey' }),
    index('poll_votes_message_idx')
      .using('btree', table.messageId)
      .where(sql`deleted_at is null`),
  ],
);

/**
 * FR-5.16 — what a public page said about itself, by the hash of the normalised
 * URL asked for. A cache of someone else's page; never conversation data.
 */
export const linkPreviews = chat.table(
  'link_previews',
  {
    urlHash: text('url_hash').primaryKey(),
    url: text('url').notNull(),
    status: text('status').notNull(), // 'ok' | 'none' — parsed in domain/link-preview.ts
    title: text('title'),
    description: text('description'),
    siteName: text('site_name'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    index('link_previews_expiry_idx')
      .using('btree', table.expiresAt)
      .where(sql`deleted_at is null`),
  ],
);

/**
 * chat's own copy of who users are (D-129) — fed by identity's ProfileChanged
 * and AdminChanged (D-130), replacing the reads of `identity.profiles` and
 * `identity.admins` chat made while it shared their database.
 *
 * No `deleted_at`, on purpose, as before: a person who deleted their profile
 * keeps their name on the messages they already sent. `displayName` is null
 * for a row an AdminChanged created before its ProfileChanged arrived — every
 * reader already left-joins and tolerates a missing name.
 */
export const users = chat.table('users', {
  id: uuid('id').primaryKey(),
  displayName: text('display_name'),
  /** D-122 — the public URL of their picture, or null. */
  avatarUrl: text('avatar_url'),
  isAdmin: boolean('is_admin').notNull().default(false),
  /** D-173 — copy of identity.profiles.show_read_receipts, fed by ProfileChanged. Default shown. */
  showReadReceipts: boolean('show_read_receipts').notNull().default(true),
  /** D-173 — copy of identity.profiles.show_last_seen. */
  showLastSeen: boolean('show_last_seen').notNull().default(true),
  profileAt: timestamp('profile_at', { withTimezone: true, mode: 'string' }),
  adminAt: timestamp('admin_at', { withTimezone: true, mode: 'string' }),
});

/** chat's own copy of `identity.blocks` (D-129, D-120), fed by BlockChanged. */
export const blocks = chat.table(
  'blocks',
  {
    blockerId: uuid('blocker_id').notNull(),
    blockedId: uuid('blocked_id').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
    sourceAt: timestamp('source_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.blockerId, table.blockedId], name: 'blocks_pkey' })],
);

/** chat's own copy of `identity.friend_requests` (D-129, D-159), fed by FriendshipChanged. */
export const friendships = chat.table('friendships', {
  requestId: uuid('request_id').primaryKey(),
  fromUserId: uuid('from_user_id').notNull(),
  toUserId: uuid('to_user_id').notNull(),
  status: text('status').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  sourceAt: timestamp('source_at', { withTimezone: true, mode: 'string' }).notNull(),
});

/**
 * FR-7.3, D-152 — the moderation review trail: one row per admin decision on a
 * message moderation retracted. Append-only; a message's newest row is its
 * review state. `restored` and the `retracted*` snapshot are written with the
 * decision so the log keeps listing a message the decision restored.
 */
export const moderationReviews = chat.table(
  'moderation_reviews',
  {
    id: uuid('id').primaryKey().notNull(),
    messageId: uuid('message_id').notNull(), // chat.messages.id; no FK (D-104)
    reviewerId: uuid('reviewer_id').notNull(), // identity.profiles.id, the admin; no FK (D-104)
    decision: text('decision').notNull(), // 'approved' | 'rejected' | 'pending' — parsed in domain/moderation-review.ts
    reason: text('reason'),
    restored: boolean('restored').notNull(),
    retractedAt: timestamp('retracted_at', { withTimezone: true, mode: 'string' }).notNull(),
    retractedReason: text('retracted_reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    index('moderation_reviews_message_idx')
      .using('btree', table.messageId, table.createdAt.desc(), table.id.desc())
      .where(sql`deleted_at is null`),
  ],
);

/**
 * F2, FR-2.12, D-176 — a group's invite link. Only the token's SHA-256 is kept
 * (`tokenHash`); `useCount` is bumped by one conditional UPDATE. The unique
 * `token_hash` and the partial unique index "one live link per group" are the
 * migration's: the join lookup and `replaceActive` depend on them.
 */
export const groupInvites = chat.table('group_invites', {
  id: uuid('id').primaryKey().notNull(),
  conversationId: uuid('conversation_id').notNull(), // chat.conversations.id; no FK (D-104)
  tokenHash: text('token_hash').notNull(),
  createdBy: uuid('created_by').notNull(), // identity.profiles.id; no FK (D-104)
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }),
  maxUses: integer('max_uses'),
  useCount: integer('use_count').default(0).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});

/**
 * FR-7.1, D-187 — the banned terms an admin edits. `normalized` is the folded form
 * (`domain/banned-term.ts`) that text is matched against. The partial unique index on it
 * (live rows only) is the migration's: `create` and `rename` depend on it to answer CONFLICT.
 */
export const bannedTerms = chat.table('banned_terms', {
  id: uuid('id').primaryKey().notNull(),
  term: text('term').notNull(),
  normalized: text('normalized').notNull(),
  createdBy: uuid('created_by'), // identity.profiles.id, the admin; null when seeded; no FK (D-104)
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  updatedBy: uuid('updated_by'), // identity.profiles.id; null when seeded; no FK (D-104)
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});
