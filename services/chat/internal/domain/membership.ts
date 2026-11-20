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

  /**
   * D-163 — the conversation head at the moment this member left or was
   * removed: the last message they may still read. `null`/absent while they
   * are in the group. A former member with no value here (an account erased
   * by FR-1.12, a row nothing sealed) reads nothing.
   */
  readonly leftAtSeq?: number | null;

  /**
   * D-176 — who removed this member, when the owner did (`remove-member`); `null`
   * or absent for someone who left of their own accord, and while they are in.
   * An invite link never brings back someone the owner removed; the owner adding
   * them again (`add-member`) clears it.
   */
  readonly removedBy?: string | null;
}

export const isDeleted = (membership: Membership): boolean => membership.deletedAt !== null;

/**
 * What a person may read of a conversation's history (D-163): `floor` is
 * exclusive (FR-2.3), `ceiling` is inclusive and `null` for someone still in
 * the group. A former member keeps what was said while they were in, read-only.
 */
export interface HistoryAccess {
  readonly floor: number;
  readonly ceiling: number | null;
}

/** `null`: no reading at all (never a member, or a former member nothing sealed). */
export const historyAccess = (membership: Membership | null): HistoryAccess | null => {
  if (membership === null) return null;
  if (!isDeleted(membership)) return { floor: membership.joinedAtSeq, ceiling: null };
  const ceiling = membership.leftAtSeq;
  return ceiling === undefined || ceiling === null ? null : { floor: membership.joinedAtSeq, ceiling };
};
