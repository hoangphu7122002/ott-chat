import type { MemberRole } from './member-role.js';

/**
 * A user currently in a conversation (GLOSSARY.md "Member"). This is the
 * authorisation input — being a member is what permits sending and
 * receiving, and authorisation must never read eventually-consistent data
 * (D-49): chat owns this table itself.
 *
 * `joinedAtSeq` is set from the conversation's head at the moment of
 * joining: a member sees nothing sent before they joined (FR-2.3, FR-4.3).
 * Leaving is a soft delete (`deletedAt`) — the messages a member sent stay.
 */
export interface Membership {
  readonly conversationId: string;
  readonly userId: string;
  readonly role: MemberRole;
  readonly joinedAtSeq: number;
  readonly deletedAt: Date | null;
}

export const isDeleted = (membership: Membership): boolean => membership.deletedAt !== null;
