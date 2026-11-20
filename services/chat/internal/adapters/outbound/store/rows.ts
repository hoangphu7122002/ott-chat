import type { Conversation } from '@chat/domain/conversation.js';
import type { ConversationKind } from '@chat/domain/conversation-kind.js';
import type { GroupName } from '@chat/domain/group-name.js';
import type { Attachment } from '@chat/domain/media.js';
import type { MemberRole } from '@chat/domain/member-role.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Mention } from '@chat/domain/mention.js';
import type { Message } from '@chat/domain/message.js';
import type { Poll } from '@chat/domain/poll.js';
import { parseReplyRef } from './reply-preview.js';
import type { MessageKind } from '@chat/domain/message-kind.js';
import type { SystemEvent } from '@chat/domain/system-event.js';
import { parseSystemEventDto } from '@chat/contract/api/system-event.js';
import { parseSystemPeople } from './system-people.js';
import type { conversationMembers, conversations, messages } from './schema.js';

/**
 * Row shapes are inferred from the schema, never declared by hand. A hand-written
 * interface drifts from the database the moment a migration renames a column, and
 * nothing notices until a query returns undefined at runtime.
 */
type ConversationRow = typeof conversations.$inferSelect;
type MembershipRow = typeof conversationMembers.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

/** Timestamps arrive as ISO strings; the domain speaks `Date`. */
const toDate = (value: string | null): Date | null => (value === null ? null : new Date(value));

/**
 * A row's `kind` is already trusted: it was written by `createDirect` or
 * `createGroup`, which are the only paths in this repository, so it is wrapped
 * rather than re-validated. Validation belongs on the way in, at the
 * boundary that accepts outside input — not on the way out of our own writes.
 */
export const toConversation = (row: ConversationRow): Conversation => ({
  id: row.id,
  kind: { value: row.kind as ConversationKind['value'] },
  directKey: row.directKey,
  groupName: row.name === null ? null : ({ value: row.name } satisfies GroupName),
  avatarUrl: row.avatarUrl,
  ownerId: row.ownerId,
  createdAt: new Date(row.createdAt),
  deletedAt: toDate(row.deletedAt),
  pinnedMessageId: row.pinnedMessageId,
});

export const toMembership = (row: MembershipRow): Membership => ({
  conversationId: row.conversationId,
  userId: row.userId,
  role: { value: row.role as MemberRole['value'] },
  // The history floor, not only the join point: a member who deleted the
  // conversation from their list (BUG-010) sees nothing at or below the head
  // they deleted it at. Every floor read in the application layer goes through
  // this one field, so none of them can forget the clear.
  joinedAtSeq: Math.max(row.joinedAtSeq, row.clearedBeforeSeq),
  lastReadSeq: row.lastReadSeq,
  lastDeliveredSeq: row.lastDeliveredSeq,
  deletedAt: toDate(row.deletedAt),
  leftAtSeq: row.leftAtSeq,
  removedBy: row.removedBy,
});

/**
 * `media_meta` is `jsonb`, read back through `schema.ts`'s untyped column as
 * `unknown` (there is no `$type<>()` on it, and `schema.ts` is out of this
 * ticket's file scope). Shape-checked field by field rather than cast, so a
 * row written by something other than this repository (or a column that is
 * present but malformed) degrades to "no attachment" instead of throwing.
 */
interface MediaMetaShape {
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly filename?: string;
  readonly durationMs?: number;
  readonly posterKey?: string;
  readonly peaks?: readonly number[];
}

const parseMediaMeta = (value: unknown): MediaMetaShape | null => {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const { contentType, sizeBytes, filename, durationMs, posterKey, peaks } = record;
  if (typeof contentType !== 'string' || typeof sizeBytes !== 'number') return null;
  return {
    contentType,
    sizeBytes,
    ...(typeof filename === 'string' ? { filename } : {}),
    ...(typeof durationMs === 'number' ? { durationMs } : {}),
    ...(typeof posterKey === 'string' ? { posterKey } : {}),
    ...(Array.isArray(peaks) && peaks.every((peak) => typeof peak === 'number')
      ? { peaks: peaks as number[] }
      : {}),
  };
};

/**
 * `media_key` and `media_meta` are both null for a `text` message; present
 * together for anything else (`domain/media.ts`'s `validateAttachment` is
 * what guarantees they arrive that way — this function only ever reads what
 * `send` wrote).
 */
const toAttachment = (row: MessageRow): Attachment | null => {
  if (row.mediaKey === null) return null;
  const meta = parseMediaMeta(row.mediaMeta);
  if (meta === null) return null;
  return { key: row.mediaKey, ...meta };
};

/**
 * `system_event` (D-121) through the contract's one parser, so this store
 * and `realtime`'s socket push cannot read the column two ways. The DTO and
 * the domain's `SystemEvent` are the same shape by construction.
 */
const toSystemEvent = (row: MessageRow): SystemEvent | null => parseSystemEventDto(row.systemEvent);

/**
 * `mentions` is `jsonb`, read back as `unknown`. Shape-checked entry by entry,
 * like `media_meta` above: a malformed entry is dropped rather than thrown on, so
 * a bad row degrades its highlights and does not take the read down.
 */
const parseMentions = (value: unknown): readonly Mention[] => {
  if (!Array.isArray(value)) return [];
  const mentions: Mention[] = [];
  for (const entry of value as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { userId, start, length } = entry as Record<string, unknown>;
    if (typeof userId === 'string' && typeof start === 'number' && typeof length === 'number') {
      mentions.push({ userId, start, length });
    }
  }
  return mentions;
};

const mentionsOf = (row: MessageRow): { readonly mentions?: readonly Mention[] } => {
  const mentions = parseMentions(row.mentions);
  return mentions.length === 0 ? {} : { mentions };
};

/**
 * `poll` (FR-5.17) is `jsonb`, read back as `unknown` and shape-checked like
 * `media_meta`: a malformed value degrades to "no poll" instead of throwing.
 * `poll_closed_at` is its own column, merged here.
 */
const parsePoll = (value: unknown, closedAt: string | null): Poll | null => {
  if (typeof value !== 'object' || value === null) return null;
  const { options, multiple, anonymous, closesAt } = value as Record<string, unknown>;
  if (!Array.isArray(options)) return null;
  const parsed: { id: string; text: string }[] = [];
  for (const option of options as unknown[]) {
    if (typeof option !== 'object' || option === null) return null;
    const { id, text } = option as Record<string, unknown>;
    if (typeof id !== 'string' || typeof text !== 'string') return null;
    parsed.push({ id, text });
  }
  return {
    options: parsed,
    multiple: multiple === true,
    anonymous: anonymous === true,
    closesAt: typeof closesAt === 'string' ? new Date(closesAt) : null,
    closedAt: toDate(closedAt),
  };
};

/**
 * `seq` is `bigint` in Postgres, read back as `number` — safe below 2^53, which a message counter never approaches.
 *
 * `senderDisplayName` is a **required second argument**, not an optional one
 * defaulted to `null` (T13): it comes from `identity.profiles`, which is a
 * different schema and therefore a different `select` list, and a default here
 * would let a query that simply forgot to ask for the name produce a message
 * indistinguishable from one whose sender has no profile row. Every caller has
 * to say which it is.
 */
export const toMessage = (
  row: MessageRow,
  senderDisplayName: string | null,
  /**
   * QA-5 — the `messageSystemPeopleSql` column, **required** for the same
   * reason `senderDisplayName` is: a query that forgot to ask would otherwise
   * produce a system line indistinguishable from one naming nobody.
   */
  systemPeople: unknown,
  /** FR-5.7 — the `replyPreviewOf` column, **required** for the same reason: forgetting it would read as "original gone". */
  replyPreview: unknown,
): Message => ({
  id: row.id,
  conversationId: row.conversationId,
  senderId: row.senderId,
  senderDisplayName,
  kind: { value: row.kind as MessageKind['value'] },
  body: row.body ?? '',
  clientMsgId: row.clientMsgId,
  seq: Number(row.seq),
  createdAt: new Date(row.createdAt),
  deletedAt: toDate(row.deletedAt),
  attachment: toAttachment(row),
  system: toSystemEvent(row),
  forwardedFromId: row.forwardedFromId,
  ...(row.kind === 'system' ? { systemPeople: parseSystemPeople(systemPeople) } : {}),
  retractedAt: toDate(row.retractedAt),
  retractedBy: row.retractedBy,
  retractedReason: row.retractedReason,
  ...(row.editedAt === null ? {} : { editedAt: new Date(row.editedAt) }),
  ...mentionsOf(row),
  ...(row.kind === 'poll' ? { poll: parsePoll(row.poll, row.pollClosedAt) } : {}),
  ...(row.replyToId === null ? {} : { replyTo: parseReplyRef(row.replyToId, replyPreview) }),
});
