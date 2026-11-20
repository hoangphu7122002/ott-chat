import { sql, type SQL } from 'drizzle-orm';
import type { ReplyRef } from '@chat/domain/message.js';
import type { MessageKind } from '@chat/domain/message-kind.js';

/**
 * FR-5.7 — what a reply quotes of its original, as one `jsonb` object, or
 * `NULL` when the original cannot be shown to this reader.
 *
 * A **correlated subquery**, written once and embedded in every statement that
 * reads a message (history, `/sync`, search, send's echo, the event enricher),
 * so every path quotes the same way and in the same statement as the page — no
 * N+1, and no second read when the original is a thousand messages above the
 * loaded window. The preview is resolved at read time and never stored on the
 * reply, so a retraction of the original shows up the next time the reply is
 * read (FR-5.6).
 *
 * Visible only if the original is in the **same conversation**, not
 * soft-deleted (AGENTS rule 7), and above `floor` — the reader's
 * `joinedAtSeq` (FR-2.3): a member who joined after the original must not read
 * it through someone's quote. `NULL` is "cannot show", and the reply keeps its
 * pointer (`rows.ts`).
 *
 * The preview is blanked here for a retracted original and for anything that
 * is not `text` or a `poll` (whose question is its body), so retracted text never leaves the database in this column.
 *
 * Outer columns are written out as `chat.messages.*` and not interpolated from
 * the Drizzle table: the inner `r` also has `reply_to_id` and `conversation_id`,
 * and an unqualified name would silently bind to the inner one.
 */
export const REPLY_PREVIEW_MAX_CHARS = 140;

export const replyPreviewOf = (floor: SQL): SQL<unknown> => sql`(
  select jsonb_build_object(
           'seq', r.seq,
           'senderId', r.sender_id,
           'senderDisplayName', (select u.display_name from chat.users u where u.id = r.sender_id),
           'kind', r.kind,
           'retracted', r.retracted_at is not null,
           'durationMs', case when r.kind = 'audio' and r.retracted_at is null then r.media_meta->'durationMs' end,
           'preview', case when r.retracted_at is not null or r.kind not in ('text', 'poll') then ''
                           else left(coalesce(r.body, ''), ${sql.raw(String(REPLY_PREVIEW_MAX_CHARS))}) end)
    from chat.messages r
   where r.id = chat.messages.reply_to_id
     and r.conversation_id = chat.messages.conversation_id
     and r.deleted_at is null
     and r.seq > ${floor}
)`;

/** For a read made on behalf of no particular reader (the author's own echo, internal lookups). */
export const UNFILTERED: SQL = sql`0`;

/**
 * The strictest floor that is still one value for a whole conversation: used
 * where one frame goes to every member (the event enricher). A member who
 * joined later than the original sees no preview in the push and the client
 * falls back to what it has loaded; the per-reader read paths are exact.
 */
export const NEWEST_MEMBER_FLOOR: SQL = sql`coalesce((
  select max(greatest(m.joined_at_seq, m.cleared_before_seq)) from chat.conversation_members m
   where m.conversation_id = chat.messages.conversation_id and m.deleted_at is null
), 0)`;

const KINDS: readonly string[] = ['text', 'image', 'video', 'document', 'audio', 'poll', 'system'];

/**
 * The `jsonb` object back, shape-checked field by field. Anything malformed is
 * read as "original not shown", never thrown: a bad quote degrades the quote,
 * it does not take the read down.
 */
export const parseReplyRef = (messageId: string, value: unknown): ReplyRef => {
  if (typeof value !== 'object' || value === null) return { messageId, original: null };
  const { seq, senderId, senderDisplayName, kind, preview, retracted, durationMs } = value as Record<
    string,
    unknown
  >;
  if (
    typeof seq !== 'number' ||
    typeof senderId !== 'string' ||
    typeof kind !== 'string' ||
    !KINDS.includes(kind) ||
    typeof preview !== 'string' ||
    typeof retracted !== 'boolean'
  ) {
    return { messageId, original: null };
  }
  return {
    messageId,
    original: {
      seq,
      senderId,
      senderDisplayName: typeof senderDisplayName === 'string' ? senderDisplayName : null,
      kind: kind as MessageKind['value'],
      preview,
      retracted,
      ...(typeof durationMs === 'number' ? { durationMs } : {}),
    },
  };
};
