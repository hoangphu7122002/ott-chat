import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { err, notFound, ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { Executor } from './executor.js';
import type { Attachment } from '@chat/domain/media.js';
import type { Mention } from '@chat/domain/mention.js';
import type { Message } from '@chat/domain/message.js';
import type { Poll } from '@chat/domain/poll.js';
import { SYSTEM_KIND, type MessageKind } from '@chat/domain/message-kind.js';
import type { SystemEvent } from '@chat/domain/system-event.js';
import { messages, users } from './schema.js';
import { toMessage } from './rows.js';
import { messageSystemPeopleSql } from './system-people.js';
import { replyPreviewOf, UNFILTERED } from './reply-preview.js';

/**
 * The sender's name, from `chat.users` (chat's copy of the profiles, D-129), **inside the statement that
 * already touches the row** (T13). A service writes only its own schema but may
 * read and join across (AGENTS rule 6, D-06), and with no foreign keys anywhere
 * (D-104) a join needs none — the same read `conversation-repository.ts`'s
 * `listForUser` and `membership-repository.ts`'s `listMembersWithNames` do, from
 * the same one declaration in `schema.ts`.
 *
 * A correlated scalar subquery rather than a `left join`, because the two
 * places it is used are an `insert … returning` and an `update … returning`,
 * and neither may carry a join. It is still one statement, which is the whole
 * point: `send` is the hot write path (FR-4.4 — sender latency independent of
 * group size), and a name resolved with a second round trip would put back
 * exactly the cost release #5 took off it.
 *
 * The two read paths below (`findById`, `historyBefore`) use a `left join`
 * instead — same read, same one statement, and the idiomatic shape for a
 * `select`. Both are `left`/outer on purpose: an id with no profile row must
 * read back as a message with no name, never as no message.
 *
 * `chat.users` has no `deleted_at` at all —
 * see `schema.ts`. A soft-deleted sender keeps their name on the
 * messages they already sent.
 */
const senderDisplayNameSql = sql<
  string | null
>`(select ${users.displayName} from ${users} where ${users.id} = ${messages.senderId})`;

/**
 * `send`'s return type is left to infer (no `: MessageRepository`
 * annotation) rather than declared: the object literal below has a `send`
 * with a trailing optional `attachment` parameter the frozen `MessageRepository`
 * interface (`application/ports.ts`) does not, and an explicit annotation
 * would erase it — every caller would go back to seeing only 6 parameters.
 * Leaving it inferred keeps this assignable to `MessageRepository` wherever
 * that is what is wanted (an extra optional trailing parameter is always
 * safe to drop) while `application/send-message.ts`'s
 * `MessageRepositoryWithMedia` can still see the 7th.
 *
 * Takes `db` as a constructor argument — never a module singleton.
 */
export const createMessageRepository = (db: Executor) => {
  // A local binding rather than `this.findById`: `retract` needs it, and these
  // are object-literal methods, so `this` is whatever the caller invoked them
  // on. Ports get destructured (`const { retract } = repo`) and handed around
  // as bare functions all over this codebase, and the day one of them is,
  // `this` would be `undefined` at runtime with nothing at compile time saying
  // so.
  const findById = async (messageId: string): Promise<Result<Message, AppError>> => {
    try {
      const rows = await db
        .select({
          messages,
          senderDisplayName: users.displayName,
          systemPeople: messageSystemPeopleSql,
          replyPreview: replyPreviewOf(UNFILTERED),
        })
        .from(messages)
        // One statement, not two: the name comes back with the row (T13), and
        // so do a system line's people (QA-5).
        .leftJoin(users, eq(users.id, messages.senderId))
        .where(eq(messages.id, messageId))
        .limit(1);
      const row = rows[0];
      // `deleted_at` is not filtered here. The use case checks it and answers
      // NotFound itself, so that "gone" and "you may not touch it" stay one
      // decision made in one place rather than two that can disagree.
      if (row === undefined) return err(notFound('message'));
      return ok(toMessage(row.messages, row.senderDisplayName, row.systemPeople, row.replyPreview));
    } catch (error) {
      return err(toAppError('findById', error));
    }
  };

  return {
    /**
     * Idempotent on `(conversationId, clientMsgId)` (FR-3.8): the unique index
     * already in the schema is the mechanism. A resend conflicts, and the
     * `onConflictDoUpdate` set is a no-op — it exists only so Postgres's
     * `RETURNING` hands back the *existing* row (with its original `seq`)
     * instead of the insert being silently dropped.
     */
    async send(
      conversationId: string,
      senderId: string,
      kind: MessageKind,
      body: string,
      clientMsgId: string,
      now: Date,
      /**
       * Not on `MessageRepository` (`application/ports.ts`, frozen for this
       * ticket) — `send-message.ts`'s `MessageRepositoryWithMedia` is what
       * actually calls this with a 7th argument. Optional and defaulted to
       * `null` so every existing caller (and every existing test) that only
       * ever knew about 6 keeps compiling and keeps working unchanged.
       */
      attachment: Attachment | null = null,
      /** FR-5.7 — validated by `send-message.ts`; no foreign key holds it (D-104). */
      replyToId: string | null = null,
      /** Forwarding (`application/forward-message.ts`): the original's id. Optional, like `attachment`. */
      forwardedFromId: string | null = null,
      /** FR-5.13 — validated by `send-message.ts` (`resolveMentions`). Optional, like `attachment`. */
      mentions: readonly Mention[] = [],
      /** FR-5.17 — the definition of a `poll`, validated by `createPoll`; null for every other kind. */
      poll: Poll | null = null,
    ): Promise<Result<Message, AppError>> {
      try {
        const [row] = await db
          .insert(messages)
          .values({
            id: uuidv7(now.getTime()),
            conversationId,
            senderId,
            kind: kind.value,
            body,
            // `media_meta` is `jsonb`; Drizzle's own column mapper
            // (`PgJsonb.mapToDriverValue`) runs `JSON.stringify` on whatever is
            // passed here before it reaches `postgres.js` — a bare object is
            // correct through the query builder. The trap the troubleshooting
            // skill warns about (`postgres.js` will not encode a bare object;
            // pass `JSON.stringify(...)`) is for a *raw* `sql` tagged-template
            // query, which bypasses this mapper entirely — not this call.
            mediaKey: attachment === null ? null : attachment.key,
            mediaMeta:
              attachment === null
                ? null
                : {
                    contentType: attachment.contentType,
                    sizeBytes: attachment.sizeBytes,
                    ...(attachment.filename === undefined ? {} : { filename: attachment.filename }),
                    ...(attachment.durationMs === undefined ? {} : { durationMs: attachment.durationMs }),
                    ...(attachment.posterKey === undefined ? {} : { posterKey: attachment.posterKey }),
                    ...(attachment.peaks === undefined ? {} : { peaks: attachment.peaks }),
                  },
            clientMsgId,
            replyToId,
            forwardedFromId,
            // `jsonb` through the query builder's own mapper (see `mediaMeta` above); null, not `[]`, for none.
            mentions: mentions.length === 0 ? null : mentions,
            poll:
              poll === null
                ? null
                : {
                    options: poll.options,
                    multiple: poll.multiple,
                    anonymous: poll.anonymous,
                    closesAt: poll.closesAt === null ? null : poll.closesAt.toISOString(),
                  },
            createdAt: now.toISOString(),
          })
          .onConflictDoUpdate({
            target: [messages.conversationId, messages.clientMsgId],
            set: { deletedAt: messages.deletedAt },
          })
          // Still one statement — see `senderDisplayNameSql` above. The echo a
          // sender gets back carries the same `senderDisplayName` the same
          // message will carry when anyone else reads it, so a client that
          // merges its own send into the thread does not have to special-case
          // the one message it put there itself.
          .returning({
            ...getTableColumns(messages),
            senderDisplayName: senderDisplayNameSql,
            systemPeople: messageSystemPeopleSql,
            replyPreview: replyPreviewOf(UNFILTERED),
          });
        if (row === undefined) return err(toAppError('send', new Error('insert returned no row')));
        return ok(toMessage(row, row.senderDisplayName, row.systemPeople, row.replyPreview));
      } catch (error) {
        return err(toAppError('send', error));
      }
    },

    /**
     * D-121 — a group change as a message. `sender_id` is the actor, `body`
     * is `''` (so the conversation summary trigger's preview is `''`, never a
     * name the server would have to localise), and `system_event` carries
     * what happened. A fresh `client_msg_id` each time: two identical renames
     * are two changes, never one retried request. The one exception is a call
     * log (D-153): its `callId` *is* the `client_msg_id`, so the call is its own
     * idempotency key and `findByClientMsgId` can say it was already written.
     *
     * `system_event` goes through the Drizzle query builder, whose `jsonb`
     * mapper stringifies it — the bare-object trap is raw `sql` only.
     */
    async appendSystem(
      conversationId: string,
      event: SystemEvent,
      now: Date,
    ): Promise<Result<Message, AppError>> {
      try {
        const [row] = await db
          .insert(messages)
          .values({
            id: uuidv7(now.getTime()),
            conversationId,
            senderId: event.actorId,
            kind: SYSTEM_KIND.value,
            body: '',
            systemEvent: event,
            clientMsgId: event.type === 'call_ended' ? event.callId : uuidv7(now.getTime()),
            createdAt: now.toISOString(),
          })
          .returning({
            ...getTableColumns(messages),
            senderDisplayName: senderDisplayNameSql,
            systemPeople: messageSystemPeopleSql,
            replyPreview: replyPreviewOf(UNFILTERED),
          });
        if (row === undefined) return err(toAppError('appendSystem', new Error('insert returned no row')));
        return ok(toMessage(row, row.senderDisplayName, row.systemPeople, row.replyPreview));
      } catch (error) {
        return err(toAppError('appendSystem', error));
      }
    },

    async findByClientMsgId(
      conversationId: string,
      clientMsgId: string,
    ): Promise<Result<Message | null, AppError>> {
      try {
        const rows = await db
          .select({
            messages,
            senderDisplayName: users.displayName,
            systemPeople: messageSystemPeopleSql,
            replyPreview: replyPreviewOf(UNFILTERED),
          })
          .from(messages)
          .leftJoin(users, eq(users.id, messages.senderId))
          .where(
            and(
              eq(messages.conversationId, conversationId),
              eq(messages.clientMsgId, clientMsgId),
              isNull(messages.deletedAt),
            ),
          )
          .limit(1);
        const row = rows[0];
        if (row === undefined) return ok(null);
        return ok(toMessage(row.messages, row.senderDisplayName, row.systemPeople, row.replyPreview));
      } catch (error) {
        return err(toAppError('findByClientMsgId', error));
      }
    },

    /**
     * Reads backwards from `beforeSeq` (or the newest page, when `null`),
     * newest first, at most `limit` items — never OFFSET (FR-3.2, NFR-2).
     * `seq` must be strictly greater than `joinedAtSeq`: that is the seq of
     * whatever was newest when the member joined, and it was sent before
     * they joined (FR-2.3).
     */
    async historyBefore(
      conversationId: string,
      beforeSeq: number | null,
      joinedAtSeq: number,
      limit: number,
      ceilingSeq: number | null = null,
    ): Promise<Result<Message[], AppError>> {
      try {
        const rows = await db
          .select({
            messages,
            senderDisplayName: users.displayName,
            systemPeople: messageSystemPeopleSql,
            replyPreview: replyPreviewOf(sql`${joinedAtSeq}`),
          })
          .from(messages)
          // One statement for the page **and** every sender's name (T13), and
          // every system line's people (QA-5), each a primary-key probe per row. The
          // alternative — a page, then one lookup per distinct sender — is the
          // N+1 on the hottest read path in the app, and the page is already
          // capped at `limit`, so the join costs one index probe per row.
          .leftJoin(users, eq(users.id, messages.senderId))
          .where(
            and(
              eq(messages.conversationId, conversationId),
              isNull(messages.deletedAt),
              gt(messages.seq, joinedAtSeq),
              // D-163: a former member reads up to the seq they left at.
              ceilingSeq === null ? undefined : lte(messages.seq, ceilingSeq),
              beforeSeq === null ? undefined : lt(messages.seq, beforeSeq),
            ),
          )
          .orderBy(desc(messages.seq))
          .limit(limit);
        return ok(
          rows.map((row) =>
            toMessage(row.messages, row.senderDisplayName, row.systemPeople, row.replyPreview),
          ),
        );
      } catch (error) {
        return err(toAppError('historyBefore', error));
      }
    },

    /**
     * Release #18 (FR-10.3) — list live non-empty text messages in a closed seq range [fromSeq, toSeq],
     * strictly greater than joinedAtSeq, ordered ascending by seq, up to limit.
     * Filters out deleted_at IS NOT NULL, retracted_at IS NOT NULL, non-text kinds, and whitespace-only bodies.
     */
    async listInRange(
      conversationId: string,
      fromSeq: number,
      toSeq: number,
      joinedAtSeq: number,
      limit: number,
    ): Promise<Result<Message[], AppError>> {
      try {
        const rows = await db
          .select({
            messages,
            senderDisplayName: users.displayName,
            systemPeople: messageSystemPeopleSql,
            replyPreview: replyPreviewOf(sql`${joinedAtSeq}`),
          })
          .from(messages)
          .leftJoin(users, eq(users.id, messages.senderId))
          .where(
            and(
              eq(messages.conversationId, conversationId),
              isNull(messages.deletedAt),
              isNull(messages.retractedAt),
              eq(messages.kind, 'text'),
              sql`coalesce(${messages.body}, '') ~ '[^[:space:]]'`,
              gt(messages.seq, joinedAtSeq),
              gte(messages.seq, fromSeq),
              lte(messages.seq, toSeq),
            ),
          )
          .orderBy(asc(messages.seq))
          .limit(limit);
        return ok(
          rows.map((row) =>
            toMessage(row.messages, row.senderDisplayName, row.systemPeople, row.replyPreview),
          ),
        );
      } catch (error) {
        return err(toAppError('listInRange', error));
      }
    },

    findById,

    /**
     * FR-5.6 / FR-7.2 — a soft retraction: `retracted_at` is set, the row stays,
     * the `seq` is untouched.
     *
     * `isNull(messages.retractedAt)` in the WHERE is what makes a second
     * retraction leave the first one's reason alone. The use case already
     * returns early for an already-retracted message, so this guard should never
     * fire — it is here because the use case's check and this write are not one
     * transaction, and two moderation deliveries of the same event can interleave
     * between them. Postgres decides, not the ordering of two reads.
     *
     * A no-op update returns no row, which is why the miss re-reads rather than
     * erroring: "someone else retracted it a millisecond ago" is success.
     */
    async retract(
      messageId: string,
      retractedBy: string | null,
      reason: string | null,
      now: Date,
    ): Promise<Result<Message, AppError>> {
      try {
        const rows = await db
          .update(messages)
          .set({
            retractedAt: now.toISOString(),
            retractedBy,
            retractedReason: reason,
          })
          .where(and(eq(messages.id, messageId), isNull(messages.retractedAt)))
          // The name travels with the retraction too — still one statement
          // (see `senderDisplayNameSql`). A retracted message keeps its sender
          // name on purpose; `contract/api/message.ts` says why.
          .returning({
            ...getTableColumns(messages),
            senderDisplayName: senderDisplayNameSql,
            systemPeople: messageSystemPeopleSql,
            replyPreview: replyPreviewOf(UNFILTERED),
          });

        const row = rows[0];
        if (row !== undefined)
          return ok(toMessage(row, row.senderDisplayName, row.systemPeople, row.replyPreview));
        return findById(messageId);
      } catch (error) {
        return err(toAppError('retract', error));
      }
    },

    /**
     * D-152 — a moderation retraction undone: the three `retracted_*` columns
     * cleared in one statement. `changed_seq` moves by the trigger
     * (`bump_message_changed_seq` sees `retracted_at` change), which is what
     * carries the restored message to a client through `/sync`.
     *
     * The WHERE names exactly a moderation retraction (`retracted_by` null with a
     * reason) on a live row, so a sender's own retraction is never undone here
     * and a second call is a no-op that re-reads, like `retract`.
     */
    async restore(messageId: string): Promise<Result<Message, AppError>> {
      try {
        const rows = await db
          .update(messages)
          .set({ retractedAt: null, retractedBy: null, retractedReason: null })
          .where(
            and(
              eq(messages.id, messageId),
              isNull(messages.deletedAt),
              isNotNull(messages.retractedAt),
              isNull(messages.retractedBy),
              isNotNull(messages.retractedReason),
            ),
          )
          .returning({
            ...getTableColumns(messages),
            senderDisplayName: senderDisplayNameSql,
            systemPeople: messageSystemPeopleSql,
            replyPreview: replyPreviewOf(UNFILTERED),
          });

        const row = rows[0];
        if (row !== undefined)
          return ok(toMessage(row, row.senderDisplayName, row.systemPeople, row.replyPreview));
        return findById(messageId);
      } catch (error) {
        return err(toAppError('restore', error));
      }
    },

    /**
     * FR-5.12 — replace body and mentions, stamp `edited_at`. The `changed_seq`
     * bump is the trigger's (`bump_message_changed_seq`, migration
     * 20261118120000), in the same statement.
     *
     * `retracted_at is null` and `deleted_at is null` in the WHERE are what make
     * an edit that races a retraction lose: Postgres decides, not the order of two
     * reads. A miss re-reads and answers the row as it stands, like `retract`.
     */
    async edit(
      messageId: string,
      body: string,
      mentions: readonly Mention[],
      now: Date,
    ): Promise<Result<Message, AppError>> {
      try {
        const rows = await db
          .update(messages)
          .set({
            body,
            editedAt: now.toISOString(),
            mentions: mentions.length === 0 ? null : mentions,
          })
          .where(and(eq(messages.id, messageId), isNull(messages.retractedAt), isNull(messages.deletedAt)))
          .returning({
            ...getTableColumns(messages),
            senderDisplayName: senderDisplayNameSql,
            systemPeople: messageSystemPeopleSql,
            replyPreview: replyPreviewOf(UNFILTERED),
          });

        const row = rows[0];
        if (row !== undefined)
          return ok(toMessage(row, row.senderDisplayName, row.systemPeople, row.replyPreview));
        return findById(messageId);
      } catch (error) {
        return err(toAppError('edit', error));
      }
    },

    /**
     * R6 T6 — the query `getMediaViewUrl` (media.ts) must run before it signs
     * anything: does a live message in `conversationId` carry `key`.
     * `isNull(messages.deletedAt)` is AGENTS rule 7 — a soft-deleted message's
     * key must stop being viewable through this conversation the same way its
     * body stops being viewable through `historyBefore`.
     */
    async mediaBelongsToConversation(
      conversationId: string,
      key: string,
      joinedAtSeq: number,
      ceilingSeq: number | null = null,
    ): Promise<Result<boolean, AppError>> {
      try {
        const rows = await db
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, conversationId),
              // Either the attachment itself or its poster frame. A video's
              // poster is a second object with its own key, and it lives in
              // `media_meta` rather than `media_key` — so matching only the
              // latter refuses every poster, and a `<video>` renders with no
              // still. The client asks for both through the same route, so
              // both have to be answerable by it.
              or(eq(messages.mediaKey, key), sql`${messages.mediaMeta}->>'posterKey' = ${key}`),
              isNull(messages.deletedAt),
              // The same rule `historyBefore` applies above (FR-2.3). Without it
              // this answers "is the key in this conversation", when the question
              // the handler is asking is "may this caller see it" — and a member
              // who joins a group could fetch every attachment ever posted in it,
              // including the ones their own history read correctly hides.
              gt(messages.seq, joinedAtSeq),
              // D-163: and a former member only up to the seq they left at.
              ceilingSeq === null ? undefined : lte(messages.seq, ceilingSeq),
            ),
          )
          .limit(1);
        return ok(rows.length > 0);
      } catch (error) {
        return err(toAppError('mediaBelongsToConversation', error));
      }
    },
  };
};
