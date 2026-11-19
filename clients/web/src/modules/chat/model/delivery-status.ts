import type { MemberDto } from '@chat/contract/api/member';
import { isSystemMessage } from './thread-layout';
import type { ChatMessage } from './types';

/**
 * What the sender sees under their own message: Sent, Delivered, Seen
 * (FR-3.7, D-165). One definition, in pure functions, for a direct and a group
 * alike; `ReadIndicator` and the detail sheet only draw what these decide.
 *
 * **The model is a cursor per member, not a row per message** (D-09), so every
 * answer here is `member.lastXSeq >= message.seq`. The price, stated once: a
 * cursor can say *that* somebody has read up to a message, **never when**.
 * WhatsApp's "Message info" lists a time beside every name because it keeps a
 * receipt per message and per recipient; this app deliberately does not, so the
 * detail sheet is three groups of names and no timestamps, and nothing here may
 * grow a clock without a decision replacing D-09.
 *
 * Every function takes `members` = the **live** roster (`MemberPageDto.items`)
 * and never `formerMembers`: somebody who left has a frozen cursor, and
 * counting it would report a recipient who is not in the room (D-163).
 */

/** How many names the detail sheet draws before it says "and N more". */
export const RECEIPT_DETAIL_LIMIT = 50;

export type ReceiptStatus = 'sent' | 'delivered' | 'seen';

/**
 * How far a member's devices have stored what was sent. Read implies delivered
 * (the server lifts one with the other, D-165), but a roster fetched from an
 * older server, or a `ReadFrame` that outran its `DeliveredFrame`, can show
 * `lastReadSeq` ahead — so the larger of the two is the truth, never the
 * delivery mark alone.
 */
export function deliveredThrough(member: MemberDto): number {
  return Math.max(member.lastDeliveredSeq ?? 0, member.lastReadSeq);
}

/** The people other than the caller — the only ones a receipt is about. */
function others(members: readonly MemberDto[], callerId: string): readonly MemberDto[] {
  return members.filter((member) => member.userId !== callerId);
}

export interface MessageReceipts {
  /** Read it (their read mark is at or past the message). */
  readonly seen: readonly MemberDto[];
  /** Their device has it, they have not read it yet. */
  readonly delivered: readonly MemberDto[];
  /** Nothing from their device yet: offline, or not opened the app since. */
  readonly pending: readonly MemberDto[];
}

/** Every other live member, in exactly one of the three groups. */
export function receiptsFor(members: readonly MemberDto[], seq: number, callerId: string): MessageReceipts {
  const seen: MemberDto[] = [];
  const delivered: MemberDto[] = [];
  const pending: MemberDto[] = [];
  for (const member of others(members, callerId)) {
    if (member.lastReadSeq >= seq) seen.push(member);
    else if (deliveredThrough(member) >= seq) delivered.push(member);
    else pending.push(member);
  }
  return { seen, delivered, pending };
}

/**
 * The one word for a message. A direct conversation is a group of one other
 * person, so it is the same rule: **Seen** when *every* other live member has
 * read it (the minimum read mark is at or past it), **Delivered** when every
 * one has stored it (the minimum delivery mark), otherwise **Sent**. A message
 * to a conversation with nobody else in it is just Sent.
 *
 * Partial progress in a group is not a fourth word: "Seen by 2" is the existing
 * receipt line, and "Delivered to 3 of 5" is in the detail sheet only.
 */
export function receiptStatus(members: readonly MemberDto[], seq: number, callerId: string): ReceiptStatus {
  const { seen, delivered, pending } = receiptsFor(members, seq, callerId);
  const total = seen.length + delivered.length + pending.length;
  if (total === 0) return 'sent';
  if (seen.length === total) return 'seen';
  if (pending.length === 0) return 'delivered';
  return 'sent';
}

/**
 * The `seq` of the caller's newest own message the status line sits under: the
 * newest **non-system** `sent` message they wrote. System lines never carry a
 * receipt; a message still `sending` has no `seq` and draws its own state.
 * Older messages stay quiet — a cursor makes their status the same fact again.
 */
export function newestOwnSeq(messages: readonly ChatMessage[], callerId: string): number | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === undefined || isSystemMessage(message)) continue;
    if (message.status === 'sent' && message.senderId === callerId) return message.seq;
  }
  return null;
}

/** The first `limit` of a list and how many were left out, so a big group cannot render a thousand rows. */
export function capped<T>(
  items: readonly T[],
  limit: number = RECEIPT_DETAIL_LIMIT,
): { readonly shown: readonly T[]; readonly hidden: number } {
  return { shown: items.slice(0, limit), hidden: Math.max(0, items.length - limit) };
}
