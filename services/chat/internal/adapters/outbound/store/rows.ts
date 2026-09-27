import type { Conversation } from '@chat/domain/conversation.js';
import type { ConversationKind } from '@chat/domain/conversation-kind.js';
import type { GroupName } from '@chat/domain/group-name.js';
import type { Attachment } from '@chat/domain/media.js';
import type { MemberRole } from '@chat/domain/member-role.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';
import type { MessageKind } from '@chat/domain/message-kind.js';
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
});

export const toMembership = (row: MembershipRow): Membership => ({
  conversationId: row.conversationId,
  userId: row.userId,
  role: { value: row.role as MemberRole['value'] },
  joinedAtSeq: row.joinedAtSeq,
  lastReadSeq: row.lastReadSeq,
  lastDeliveredSeq: row.lastDeliveredSeq,
  deletedAt: toDate(row.deletedAt),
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
}

const parseMediaMeta = (value: unknown): MediaMetaShape | null => {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const { contentType, sizeBytes, filename, durationMs, posterKey } = record;
  if (typeof contentType !== 'string' || typeof sizeBytes !== 'number') return null;
  return {
    contentType,
    sizeBytes,
    ...(typeof filename === 'string' ? { filename } : {}),
    ...(typeof durationMs === 'number' ? { durationMs } : {}),
    ...(typeof posterKey === 'string' ? { posterKey } : {}),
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

/** `seq` is `bigint` in Postgres, read back as `number` — safe below 2^53, which a message counter never approaches. */
export const toMessage = (row: MessageRow): Message => ({
  id: row.id,
  conversationId: row.conversationId,
  senderId: row.senderId,
  kind: { value: row.kind as MessageKind['value'] },
  body: row.body ?? '',
  clientMsgId: row.clientMsgId,
  seq: Number(row.seq),
  createdAt: new Date(row.createdAt),
  deletedAt: toDate(row.deletedAt),
  attachment: toAttachment(row),
  retractedAt: toDate(row.retractedAt),
  retractedBy: row.retractedBy,
  retractedReason: row.retractedReason,
});
