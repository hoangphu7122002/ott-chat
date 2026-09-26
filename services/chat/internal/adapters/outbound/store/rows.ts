import type { Conversation } from '@chat/domain/conversation.js';
import type { ConversationKind } from '@chat/domain/conversation-kind.js';
import type { GroupName } from '@chat/domain/group-name.js';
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
  ownerId: row.ownerId,
  createdAt: new Date(row.createdAt),
  deletedAt: toDate(row.deletedAt),
});

export const toMembership = (row: MembershipRow): Membership => ({
  conversationId: row.conversationId,
  userId: row.userId,
  role: { value: row.role as MemberRole['value'] },
  joinedAtSeq: row.joinedAtSeq,
  deletedAt: toDate(row.deletedAt),
});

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
  retractedAt: toDate(row.retractedAt),
  retractedBy: row.retractedBy,
  retractedReason: row.retractedReason,
});
