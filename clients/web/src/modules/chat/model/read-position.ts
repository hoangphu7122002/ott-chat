import type { MemberDto } from '@chat/contract/api/member';
import type { ChatMessage } from './types';

/**
 * What "read" means, in one place (release #7, T4).
 *
 * The honest difficulty in read receipts is not the request — it is deciding
 * what counts as having read something, and then not letting that decision
 * drift into three different answers in three components. So it is decided
 * here, in pure functions a test can pin down, and the hook and the indicator
 * both call these rather than each having an opinion.
 *
 * **The decision: a message counts as read once it has been on screen at all.**
 * Not "dwelt on for N milliseconds" — a dwell rule needs a timer per message,
 * and the cost of being slightly generous is that someone sees a read receipt
 * for a message the reader scrolled past quickly. The cost of being stingy is
 * a receipt that never arrives, which reads as a bug. FR-3.7 asks for read
 * state, not for proof of attention.
 */

/**
 * The mark to send for a set of messages currently on screen: the highest
 * `seq` among them, or `null` when there is nothing to report.
 *
 * `sending` messages have no `seq` yet and are the caller's own anyway, so
 * they cannot move a read mark. Returning the **highest** is what keeps this
 * to one request per scroll pause instead of one per message — the server
 * only moves the mark forward, so the ones below are implied.
 */
export function highestVisibleSeq(visible: readonly ChatMessage[]): number | null {
  let highest: number | null = null;
  for (const message of visible) {
    if (message.status !== 'sent') continue;
    if (highest === null || message.seq > highest) highest = message.seq;
  }
  return highest;
}

/**
 * Whether a mark is worth sending: only when it moves the caller's own mark
 * forward. Anything else is a write that changes nothing, on the one endpoint
 * this release worried about generating real write load.
 */
export function shouldSendRead(candidate: number | null, alreadySent: number): candidate is number {
  return candidate !== null && candidate > alreadySent;
}

/**
 * Which *other* members have read up to `seq` — the rows behind "seen by N"
 * (FR-3.7), so one definition of "has read this" serves both the number and
 * the names.
 *
 * The caller is excluded because "seen by 1" meaning yourself is not
 * information. A member whose mark is at or past `seq` has read it — the mark
 * is a high-water mark, so `>=` is the whole test.
 *
 * **Pass `items` and only `items`** (T10): somebody who has left has a
 * `lastReadSeq` frozen at whatever it was when they left, and counting it would
 * report a reader who is not in the room.
 *
 * T14 added this beside `seenByCount` rather than replacing it. FR-3.7 asks
 * how many, and that stays the answer once more than a couple of people have
 * read a message — a list of eight names under a bubble is not a receipt. The
 * names are a rendering choice `ReadIndicator` makes at small N, from the same
 * rows the count comes from, so the two can never disagree.
 */
export function seenByMembers(
  members: readonly MemberDto[],
  seq: number,
  callerId: string,
): readonly MemberDto[] {
  // FR-3.9, D-173: a member whose read position is withheld (`readHidden`) never counts.
  return members.filter(
    (member) => member.userId !== callerId && member.readHidden !== true && member.lastReadSeq >= seq,
  );
}

/** How many of them there are — the number "seen by N" states. */
export function seenByCount(members: readonly MemberDto[], seq: number, callerId: string): number {
  return seenByMembers(members, seq, callerId).length;
}

/**
 * The caller's own mark as the server currently has it — what a client reads
 * back after a reconnect rather than assuming the gap was empty (FR-3.6).
 */
export function ownReadSeq(members: readonly MemberDto[], callerId: string): number {
  return members.find((member) => member.userId === callerId)?.lastReadSeq ?? 0;
}

/**
 * Applies a `ReadFrame` to a conversation's members: raises `userId`'s
 * `lastReadSeq` to `seq`, never lowers it. Returns the **same array** when
 * nothing changes — a replayed or reordered frame, a lower mark, or someone not
 * in the list (a member this client has not loaded yet; the next `listMembers`
 * brings them with their mark) — so a store can tell "no change" by identity
 * and skip a re-render.
 */
export function withAdvancedRead(
  members: readonly MemberDto[],
  userId: string,
  seq: number,
): readonly MemberDto[] {
  const target = members.find((member) => member.userId === userId);
  if (target === undefined || target.lastReadSeq >= seq) return members;
  // Read implies delivered (D-165): the server lifts both in one statement, so
  // the local copy lifts both too, and a `ReadFrame` alone is enough to turn a
  // sender's "Sent" into "Seen" without waiting for a `DeliveredFrame`.
  return members.map((member) =>
    member === target
      ? { ...member, lastReadSeq: seq, lastDeliveredSeq: Math.max(member.lastDeliveredSeq ?? 0, seq) }
      : member,
  );
}

/**
 * Applies a `DeliveredFrame` (FR-3.7, D-165): raises `userId`'s
 * `lastDeliveredSeq` to `seq`, never lowers it, and returns the **same array**
 * when nothing changes — same contract as `withAdvancedRead`.
 */
export function withAdvancedDelivered(
  members: readonly MemberDto[],
  userId: string,
  seq: number,
): readonly MemberDto[] {
  const target = members.find((member) => member.userId === userId);
  if (target === undefined || (target.lastDeliveredSeq ?? 0) >= seq) return members;
  return members.map((member) => (member === target ? { ...member, lastDeliveredSeq: seq } : member));
}
