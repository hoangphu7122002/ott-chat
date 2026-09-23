import type { Conversation } from '@chat/domain/conversation.js';
import type { ConversationKind } from '@chat/domain/conversation-kind.js';
import type { GroupName } from '@chat/domain/group-name.js';
import type { MemberRole } from '@chat/domain/member-role.js';
import type { Membership } from '@chat/domain/membership.js';
import type { conversationMembersInChat, conversationsInChat } from './schema.js';

/**
 * Row shapes are inferred from the schema, never declared by hand. A hand-written
 * interface drifts from the database the moment a migration renames a column, and
 * nothing notices until a query returns undefined at runtime.
 */
type ConversationRow = typeof conversationsInChat.$inferSelect;
type MembershipRow = typeof conversationMembersInChat.$inferSelect;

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
