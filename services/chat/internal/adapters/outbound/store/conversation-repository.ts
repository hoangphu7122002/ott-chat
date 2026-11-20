import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { err, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { Executor } from './executor.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { ConversationKind } from '@chat/domain/conversation-kind.js';
import type { GroupAvatar } from '@chat/domain/group-avatar.js';
import type { GroupName } from '@chat/domain/group-name.js';
import type { MessageKind } from '@chat/domain/message-kind.js';
import { parseSystemEventDto } from '@chat/contract/api/system-event.js';
import type { ConversationListEntry, ConversationRepository } from '@chat/application/ports.js';
import { conversationMembers as members, conversations } from './schema.js';
import { toConversation } from './rows.js';
import { parseSystemPeople, systemPeopleOf } from './system-people.js';

/**
 * What the conversation-list statement below returns, one row per conversation.
 *
 * Declared by hand rather than inferred from `schema.ts`, because this is the
 * one query in this file that Drizzle's builder does not shape: `db.execute`
 * hands back whatever `postgres.js` parsed, so `timestamptz` arrives as a
 * `Date` (not the `mode: 'string'` the schema declares for the builder), and
 * the three `last_*` columns are expressions rather than columns at all.
 */
interface ConversationListRow {
  /** `db.execute` is generic over `Record<string, unknown>`; the named columns below are what this query actually selects. */
  readonly [column: string]: unknown;
  readonly id: string;
  readonly kind: string;
  readonly name: string | null;
  readonly avatar_url: string | null;
  readonly owner_id: string | null;
  readonly direct_key: string | null;
  readonly created_at: Date;
  readonly last_sender_id: string | null;
  readonly last_sender_display_name: string | null;
  readonly last_kind: string | null;
  readonly last_body: string | null;
  readonly last_retracted: boolean | null;
  readonly last_created_at: Date | null;
  /** D-121 — `jsonb`, parsed by postgres.js; null unless the newest message is a system one. */
  readonly last_system_event: unknown;
  /** QA-3 — `jsonb` array of `{ id, displayName }`, null when there is no system event or no profile matched. */
  readonly last_system_people: unknown;
  readonly unread_count: number;
  /** FR-5.13 — an unread live message mentions the caller. */
  readonly has_unread_mention: boolean;
  readonly peer_user_id: string | null;
  readonly peer_display_name: string | null;
  readonly peer_avatar_url: string | null;
  /** The caller's own pin and mute, from their membership row. */
  readonly pinned_at: Date | null;
  readonly muted_at: Date | null;
  /** FR-2.11 — null once a newer message has undone the archive. */
  readonly archived_at: Date | null;
  readonly marked_unread_at: Date | null;
  /** D-163 — the caller is out of this thread and reads it read-only. */
  readonly is_former: boolean;
}

const toListEntry = (row: ConversationListRow): ConversationListEntry => ({
  preferences: {
    pinnedAt: row.pinned_at === null ? null : new Date(row.pinned_at),
    mutedAt: row.muted_at === null ? null : new Date(row.muted_at),
    archivedAt: row.archived_at === null ? null : new Date(row.archived_at),
    markedUnreadAt: row.marked_unread_at === null ? null : new Date(row.marked_unread_at),
  },
  // Not `rows.ts`'s `toConversation`: that is typed to the Drizzle row, whose
  // timestamps are strings. Same trust, same reasoning — `kind` was written by
  // `createDirect` or `createGroup`, so it is wrapped rather than re-validated.
  conversation: {
    id: row.id,
    kind: { value: row.kind as ConversationKind['value'] },
    directKey: row.direct_key,
    groupName: row.name === null ? null : ({ value: row.name } satisfies GroupName),
    avatarUrl: row.avatar_url,
    ownerId: row.owner_id,
    createdAt: new Date(row.created_at),
    // The statement filters `c.deleted_at is null`, so every row it returns is live.
    deletedAt: null,
  },
  lastMessage:
    row.last_created_at === null || row.last_sender_id === null || row.last_kind === null
      ? null
      : {
          senderId: row.last_sender_id,
          senderDisplayName: row.last_sender_display_name,
          kind: { value: row.last_kind as MessageKind['value'] },
          // Already `null` from the statement for a retracted message, and
          // `null` in the column for anything that is not `text`.
          body: row.last_body ?? '',
          retracted: row.last_retracted === true,
          createdAt: new Date(row.last_created_at),
          system: parseSystemEventDto(row.last_system_event),
          systemPeople: parseSystemPeople(row.last_system_people),
        },
  unreadCount: Number(row.unread_count),
  hasUnreadMention: row.has_unread_mention === true,
  left: row.is_former === true,
  // A group is named by `c.name`; only a direct conversation has a peer, and
  // the statement's `c.kind = 'direct'` guard is what makes this null for one.
  directPeer:
    row.peer_user_id === null
      ? null
      : { userId: row.peer_user_id, displayName: row.peer_display_name, avatarUrl: row.peer_avatar_url },
});

/**
 * A factory, not a class — takes `db` as a constructor argument rather than
 * reaching for a module-level singleton (this is the seam that broke T5/T6
 * before). Every query filters `deleted_at` (NFR-10).
 */
export const createConversationRepository = (db: Executor): ConversationRepository => ({
  async findById(id: string): Promise<Result<Conversation, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
        .limit(1);
      return row === undefined ? err(notFound('conversation')) : ok(toConversation(row));
    } catch (error) {
      return err(toAppError('findById', error));
    }
  },

  async findDirectByKey(directKey: string): Promise<Result<Conversation | null, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.directKey, directKey), isNull(conversations.deletedAt)))
        .limit(1);
      return ok(row === undefined ? null : toConversation(row));
    } catch (error) {
      return err(toAppError('findDirectByKey', error));
    }
  },

  async createDirect(id: string, directKey: string, now: Date): Promise<Result<Conversation, AppError>> {
    try {
      const [row] = await db
        .insert(conversations)
        .values({ id, kind: 'direct', directKey, createdAt: now.toISOString(), updatedAt: now.toISOString() })
        .returning();
      if (row === undefined) return err(toAppError('createDirect', new Error('insert returned no row')));
      return ok(toConversation(row));
    } catch (error) {
      return err(toAppError('createDirect', error));
    }
  },

  async createGroup(
    id: string,
    name: GroupName,
    ownerId: string,
    now: Date,
  ): Promise<Result<Conversation, AppError>> {
    try {
      const [row] = await db
        .insert(conversations)
        .values({
          id,
          kind: 'group',
          name: name.value,
          ownerId,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        })
        .returning();
      if (row === undefined) return err(toAppError('createGroup', new Error('insert returned no row')));
      return ok(toConversation(row));
    } catch (error) {
      return err(toAppError('createGroup', error));
    }
  },

  async renameGroup(id: string, name: GroupName): Promise<Result<void, AppError>> {
    try {
      const updated = await db
        .update(conversations)
        .set({ name: name.value })
        .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
        .returning({ id: conversations.id });
      return updated.length === 0 ? err(notFound('conversation')) : ok(undefined);
    } catch (error) {
      return err(toAppError('renameGroup', error));
    }
  },

  async changeGroupAvatar(id: string, avatar: GroupAvatar): Promise<Result<void, AppError>> {
    try {
      const updated = await db
        .update(conversations)
        .set({ avatarUrl: avatar.url })
        .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
        .returning({ id: conversations.id });
      return updated.length === 0 ? err(notFound('conversation')) : ok(undefined);
    } catch (error) {
      return err(toAppError('changeGroupAvatar', error));
    }
  },

  /**
   * FR-2.5, FR-2.7. `owner_id` is what authorises; `role` on the membership
   * row is what `GET …/members` reports. Both move in one transaction, or the
   * group reports one owner while obeying another.
   */
  async transferOwnership(id: string, newOwnerId: string): Promise<Result<void, AppError>> {
    try {
      return await db.transaction(async (tx) => {
        const updated = await tx
          .update(conversations)
          .set({ ownerId: newOwnerId })
          .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
          .returning({ id: conversations.id });
        if (updated.length === 0) return err(notFound('conversation'));

        await tx
          .update(members)
          .set({ role: sql`case when ${members.userId} = ${newOwnerId} then 'owner' else 'member' end` })
          .where(
            and(
              eq(members.conversationId, id),
              or(eq(members.userId, newOwnerId), eq(members.role, 'owner')),
            ),
          );
        return ok(undefined);
      });
    } catch (error) {
      return err(toAppError('transferOwnership', error));
    }
  },

  async setPinnedMessage(id: string, messageId: string | null): Promise<Result<void, AppError>> {
    try {
      const updated = await db
        .update(conversations)
        .set({ pinnedMessageId: messageId })
        .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
        .returning({ id: conversations.id });
      return updated.length === 0 ? err(notFound('conversation')) : ok(undefined);
    } catch (error) {
      return err(toAppError('setPinnedMessage', error));
    }
  },

  /**
   * The conversation list, in **one statement** (release #8, T6; extended by
   * T10).
   *
   * Three `left join lateral`s rather than a second round trip per row: the naive
   * fix is "list the conversations, then for each one ask for its newest
   * message and its unread count", which is 1 + 2n queries for a user with n
   * conversations. Postgres does the same work either way — the same index on
   * `chat.messages`, once per conversation, since `limit 1` inside a lateral
   * stops at the first row. The difference is n round trips over the network to
   * Supabase, on the screen a user opens first.
   *
   * `explain (verbose, costs off)` over this text returns **one plan with one
   * `Query Identifier`**: a `Nested Loop Left Join` feeding each lateral, not
   * two statements. The integration test proves the other half — that the
   * adapter issues exactly one `execute` however many conversations come back.
   *
   * Written as raw SQL rather than through Drizzle's `leftJoinLateral` so that
   * what runs is exactly what is written here: `explain` over this text is the
   * proof that it is one statement, and a builder that decided to emit two
   * would not change this comment.
   *
   * **Order (chat extras):** the caller's pinned conversations first, newest
   * pin first, then everything else by last activity as before. Pin is the
   * caller's own (`cm.pinned_at`), so the same conversation sorts differently
   * for each member, which is why the server orders and no client re-sorts.
   *
   * Four rules are in the `where` clauses, not in the caller:
   * 1. `m.seq > greatest(cm.joined_at_seq, cm.cleared_before_seq)` — strictly greater, matching
   *    `message-repository.ts`'s `historyBefore` exactly (FR-2.3, and #56 is
   *    what a mismatch here looks like). A member sees nothing said before they
   *    joined, so neither the preview nor the badge may come from it.
   * 2. `m.deleted_at is null` on every read of `chat.messages`, and
   *    `c.deleted_at` / `cm.deleted_at` on the other two tables (AGENTS rule 7).
   * 3. A retracted message's `body` never leaves the database — the `case`
   *    returns `null` for one, and `last_retracted` is what the adapter renders
   *    from instead (FR-5.6, FR-7.2).
   * 4. `m.retracted_at is null`, on the **count only**. The preview still
   *    shows a retracted last message — the row must say what the last thing
   *    that happened was, and `Message retracted` is that. A *badge* pointing
   *    at something its sender withdrew is not; it sends the reader to look at
   *    a marker. (FR-5.6 keeps the message and its `seq`; FR-8.1 is about what
   *    is worth reading.)
   * 5. `m.sender_id <> $userId`, on the **count only**. Nothing moves a
   *    sender's own `last_read_seq` when they send — and nothing should:
   *    release #5 took work off the send path to keep FR-4.4 (sender latency
   *    independent of group size) true, so buying a read-side count with a
   *    write there would trade the same thing back for less. The statement
   *    already knows who is asking, so the exclusion costs nothing and lives
   *    where the count is. The **preview** deliberately keeps the caller's own
   *    messages: the row must show the last thing anyone said, including you.
   *
   * **Names come from `chat.users`, in this same statement** (T10). A
   * service writes only its own schema but may read and join across (AGENTS
   * rule 6, D-06), and there are no foreign keys anywhere (D-104), so a join
   * needs none — the same thing `services/analytics` does for `topGroups` and
   * `registrationsPerDay`, and the reason this is a join and not a call to
   * identity over HTTP. The declarations live in `external-tables.ts`, which is
   * where this service says what it reads from outside its own schema.
   *
   * Two names, for two different reasons:
   *
   * 1. `last.sender_display_name`, so a group row can read `Bình: đã gửi ảnh`
   *    rather than only `You: ` or nothing.
   * 2. The third lateral, `peer` — the **title of a direct conversation**. It
   *    has no `name` and is "named by whoever the other person is" (GLOSSARY),
   *    which is per caller in exactly the way `unread_count` and the preview
   *    already are, so it belongs here and nowhere else. `c.kind = 'direct'`
   *    inside the lateral is what keeps it null for a group, and what stops
   *    Postgres doing the work for one.
   *
   * Neither join filters on deletion (`chat.users` has no `deleted_at`), and the `peer` lateral
   * does not filter `other.deleted_at` either. That is the point of a soft
   * delete here: nothing is ever hard-deleted so that a reference stays
   * resolvable (AGENTS rule 6, NFR-10). Someone who left a direct conversation
   * is still who it is with, and a deleted account still sent what it sent.
   * `order by other.deleted_at nulls first` only decides which row wins if a
   * direct conversation somehow holds more than one other member — a live one,
   * then the earliest to join, then by id so the answer is stable.
   *
   * `left join`, never `inner`: with no foreign key to `chat.users`, an
   * id with no profile row is possible, and it must read back as a row with no
   * name rather than disappear out of somebody's conversation list.
   *
   * The denormalised `chat.conversations.last_message_*` columns are
   * deliberately unused. Their trigger fires on INSERT only, so they still name
   * a message that has since been soft-deleted or retracted, and they are the
   * same for every member however late they joined.
   *
   * D-121: a system message is the newest message like any other, so `last`
   * carries its `system_event` (the client formats the sentence, in the
   * reader's language); the count excludes `kind = 'system'` — a group change
   * is history, not something to read. Still one statement.
   *
   * QA-3: the `sys_people` lateral resolves every id the newest system event
   * names (actor, `userId`, `userIds`) to its current `chat.users`
   * name, as one `jsonb` array — so the row can name the object of the line,
   * not only its actor. It runs only where `last.system_event` is set, and
   * looks profiles up by primary key. Ids are cast to `uuid` only after
   * matching the uuid shape, so a malformed stored id is skipped rather than
   * failing the whole list. No `deleted_at` filter, for the reason the
   * sender and peer joins give.
   */
  async listForUser(userId: string): Promise<Result<ConversationListEntry[], AppError>> {
    try {
      const rows = await db.execute<ConversationListRow>(sql`
        select
          c.id,
          c.kind,
          c.name,
          c.avatar_url,
          c.owner_id,
          c.direct_key,
          c.created_at,
          last.sender_id           as last_sender_id,
          last.sender_display_name as last_sender_display_name,
          last.kind                as last_kind,
          last.body                as last_body,
          last.retracted           as last_retracted,
          last.created_at          as last_created_at,
          last.system_event        as last_system_event,
          sys_people.people        as last_system_people,
          unread.unread_count,
          mentioned.has_unread_mention,
          peer.user_id             as peer_user_id,
          peer.display_name        as peer_display_name,
          peer.avatar_url          as peer_avatar_url,
          cm.pinned_at,
          cm.muted_at,
          -- FR-2.11: archived only while nothing newer than the head at archive time exists.
          case when cm.archived_at is not null and coalesce(c.last_message_seq, 0) <= cm.archived_at_seq
               then cm.archived_at end as archived_at,
          cm.marked_unread_at,
          (cm.deleted_at is not null) as is_former
        from chat.conversations c
        join chat.conversation_members cm
          on cm.conversation_id = c.id
         and cm.user_id = ${userId}
         -- D-163: a thread the caller is out of stays, read-only, up to the seq they left at.
         and (cm.deleted_at is null or cm.left_at_seq is not null)
        left join lateral (
          select m.sender_id,
                 sp.display_name as sender_display_name,
                 m.kind,
                 case when m.retracted_at is null then m.body end as body,
                 (m.retracted_at is not null) as retracted,
                 m.created_at,
                 m.system_event
            from chat.messages m
            left join chat.users sp on sp.id = m.sender_id
           where m.conversation_id = c.id
             and m.deleted_at is null
             and m.seq > greatest(cm.joined_at_seq, cm.cleared_before_seq)
             and (cm.deleted_at is null or m.seq <= cm.left_at_seq)
           order by m.seq desc
           limit 1
        ) last on true
        left join lateral (
          select ${systemPeopleOf(sql`last.system_event`)} as people
        ) sys_people on true
        left join lateral (
          select count(*)::int as unread_count
            from chat.messages m
           where m.conversation_id = c.id
             and m.deleted_at is null
             and m.retracted_at is null
             and m.seq > greatest(cm.joined_at_seq, cm.cleared_before_seq)
             and m.seq > cm.last_read_seq
             and m.sender_id <> ${userId}
             and m.kind <> 'system'
             and cm.deleted_at is null
        ) unread on true
        left join lateral (
          -- FR-5.13: derived from the messages, so reading the conversation clears it
          -- with nothing to reset. The same "unread" as the count above, narrowed to
          -- the messages that name the caller; the containment test is what the
          -- partial gin index on mentions serves.
          select exists (
            select 1
              from chat.messages m
             where m.conversation_id = c.id
               and m.deleted_at is null
               and m.retracted_at is null
               and m.seq > greatest(cm.joined_at_seq, cm.cleared_before_seq)
               and m.seq > cm.last_read_seq
               and cm.deleted_at is null
               and m.sender_id <> ${userId}
               and m.mentions @> jsonb_build_array(jsonb_build_object('userId', ${userId}::text))
          ) as has_unread_mention
        ) mentioned on true
        left join lateral (
          select other.user_id, pp.display_name, pp.avatar_url
            from chat.conversation_members other
            left join chat.users pp on pp.id = other.user_id
           where c.kind = 'direct'
             and other.conversation_id = c.id
             and other.user_id <> ${userId}
           order by other.deleted_at nulls first, other.joined_at, other.user_id
           limit 1
        ) peer on true
        where c.deleted_at is null
          -- BUG-010: a thread the caller deleted stays out until something newer
          -- than their clear exists. 'last' is already floored at the clear, so
          -- "it has a message" is exactly "a message arrived after I deleted it".
          and (cm.hidden_at is null or last.created_at is not null)
        order by (cm.pinned_at is not null) desc, cm.pinned_at desc nulls last,
                 last.created_at desc nulls last, c.created_at desc, c.id desc
      `);
      return ok([...rows].map(toListEntry));
    } catch (error) {
      return err(toAppError('listForUser', error));
    }
  },
});
