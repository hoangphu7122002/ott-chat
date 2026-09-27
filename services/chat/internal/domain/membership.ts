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

  /**
   * FR-3.7, FR-9.2 — high-water marks, one row per member that moves, never a
   * field on each message. They live here rather than on the device, which is
   * what makes FR-9.2 free: reading on a phone clears the badge on a desktop.
   *
   * Both only ever move forward; the store enforces that with `greatest()` so
   * a replayed or out-of-order request is expected rather than an error.
   */
  readonly lastReadSeq: number;
  readonly lastDeliveredSeq: number;

  readonly deletedAt: Date | null;
}

export const isDeleted = (membership: Membership): boolean => membership.deletedAt !== null;
