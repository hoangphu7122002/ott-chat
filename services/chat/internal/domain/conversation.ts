import type { ConversationKind } from './conversation-kind.js';
import type { GroupName } from './group-name.js';

/**
 * A channel messages belong to (GLOSSARY.md "Conversation"). Soft-deleted
 * rather than removed (NFR-10): every read path must check `deletedAt`.
 *
 * A **direct** conversation has no name and no owner — `directKey` is the
 * normalised `least(a,b):greatest(a,b)` pair that makes it unique per pair
 * (D-105 area; enforced here because the database no longer checks it).
 * A **group** has both a `groupName` and an `ownerId`, never a `directKey`.
 */
export interface Conversation {
  readonly id: string;
  readonly kind: ConversationKind;
  readonly directKey: string | null;
  readonly groupName: GroupName | null;
  /** FR-2.6 — a URL, or `null`. Always `null` for a direct conversation. */
  readonly avatarUrl: string | null;
  readonly ownerId: string | null;
  readonly createdAt: Date;
  readonly deletedAt: Date | null;
  /**
   * The message pinned at the top of the thread, shared by every member, or
   * `null`/absent. Optional so a site that builds a conversation without
   * caring about pins need not spell out `null`.
   */
  readonly pinnedMessageId?: string | null;
}

export const isDeleted = (conversation: Conversation): boolean => conversation.deletedAt !== null;
