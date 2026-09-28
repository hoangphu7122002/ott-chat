import { bigint, jsonb, pgSchema, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Read-only references to tables this service does not own. A cross-schema
 * *read* is allowed (D-06: "a service writes only its own schema, but may
 * read and join across") — this is a plain SQL read via Drizzle, never an
 * import of another service's `internal/` code, so rule 4 stays intact.
 * Same pattern `notification`'s `external-tables.ts` already established.
 *
 * `realtime` owns no Postgres schema of its own — everything here is a
 * read of a table another service owns, so there is no `schema.ts` (nothing
 * to hold to an exact column match; see `notification/adapters/outbound/store/external-tables.ts`
 * for why that split exists).
 */

/**
 * `public.processed_events` — shared by every consumer of the event bus
 * (D-56), not owned by any one of them.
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

const chat = pgSchema('chat');

/**
 * `chat.conversation_members` — chat owns this table; this service only
 * reads `conversationId`, `userId` and `deletedAt` to resolve who to fan a
 * `MessageSent` out to. Unlike `notification`'s read of the same table,
 * this one never excludes the sender (FR-9.1 — their other devices are
 * members too).
 */
export const chatConversationMembers = chat.table('conversation_members', {
  conversationId: uuid('conversation_id').notNull(),
  userId: uuid('user_id').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});

/**
 * `chat.messages` — chat owns this table; this service only reads the
 * columns the socket's `MessageDto` needs. `MessageSentEvent` carries only a
 * truncated `preview`, never the full body/seq/clientMsgId — this is how
 * `realtime` gets the real row instead (see `application/ports.ts`'s
 * `MessageRepository`).
 *
 * `mediaKey`/`mediaMeta` and `retractedAt` mirror chat's own `schema.ts`
 * columns (release #6 T9) — the socket push needs both: the first to build
 * `MessageDto.media`, the second to gate it the same way chat's
 * `translate/message-dto.ts` does (a retracted message must not leak media
 * through the socket either).
 */
export const chatMessages = chat.table('messages', {
  id: uuid('id').primaryKey().notNull(),
  conversationId: uuid('conversation_id').notNull(),
  senderId: uuid('sender_id').notNull(),
  kind: text('kind').notNull(),
  body: text('body'),
  mediaKey: text('media_key'),
  mediaMeta: jsonb('media_meta'),
  /** D-121 — a system message's `SystemEventDto`; null for anything a user sent. */
  systemEvent: jsonb('system_event'),
  clientMsgId: uuid('client_msg_id').notNull(),
  seq: bigint('seq', { mode: 'number' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  retractedAt: timestamp('retracted_at', { withTimezone: true, mode: 'string' }),
  retractedReason: text('retracted_reason'),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});

/**
 * `chat.reactions` — chat owns this table (`(message_id, user_id)` primary
 * key, D-105); this service only reads `user_id` and `reaction` (release
 * #7). `ReactionAdded` carries only who reacted and with what code, never
 * the message's *current whole* summary — `announceReaction` reads every
 * row for the message fresh, the same reason `chatMessages` above exists for
 * `MessageSentEvent`'s truncated `preview`.
 */
export const chatReactions = chat.table('reactions', {
  messageId: uuid('message_id').notNull(),
  userId: uuid('user_id').notNull(),
  reaction: text('reaction').notNull(),
});

/**
 * `identity.profiles` — identity owns this table; this service reads
 * `display_name` only, for `MessageDto.senderDisplayName` (T13).
 *
 * The socket frame carries the **same DTO the HTTP route returns**
 * (`chat/contract/api/socket.ts` — "never a variant, never a subset"), and
 * `chat` fills that field by joining this table in the statement that reads
 * the message. This service rebuilds `MessageDto` by hand rather than
 * importing chat's `toMessageDto` (rule 4), so the same join has to exist
 * here or a message would show a name when fetched and none when pushed —
 * exactly the "correct at both ends, dropped by the link between them"
 * defect D-68 and `docs/ops/servant-findings.md` F-16 name.
 *
 * **`deleted_at` is deliberately not declared, and therefore never filtered
 * on**, the same as `chat`'s own copy of this declaration: nothing is ever
 * hard-deleted (AGENTS rule 6, NFR-10) so that a reference stays resolvable,
 * and a sender whose profile was deleted still sent what they sent.
 * `services/identity/internal/adapters/outbound/store/schema.ts` is the
 * source of truth for the rest of this table's shape.
 */
const identity = pgSchema('identity');

export const identityProfiles = identity.table('profiles', {
  id: uuid('id').notNull(),
  displayName: text('display_name').notNull(),
});
