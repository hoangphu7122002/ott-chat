import { err, forbidden, ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/membership.js';
import { mayShowRead } from '@chat/domain/receipt-privacy.js';
import type { MembershipRepository, NamedMembership } from './ports.js';

export interface ListMembersInput {
  readonly conversationId: string;
  readonly callerId: string;
}

/**
 * The two lists a conversation's roster is, kept apart on purpose (T10).
 *
 * `members` is who is in the conversation now — the only list anything counts.
 * `formerMembers` is everyone who has left or been removed, and exists for one
 * reason: leaving is a soft delete and the messages a member sent stay
 * (GLOSSARY "Member"), so their name must still resolve on those messages.
 * Merging the two would make "N members" and "seen by N" wrong the first time
 * somebody left.
 */
export interface ConversationMembers {
  readonly members: readonly NamedMembership[];
  readonly formerMembers: readonly NamedMembership[];
  /**
   * FR-3.9, D-173 — people whose `lastReadSeq` was **withheld from this caller**
   * (their value is 0): they, or the caller, turned read receipts off. A client
   * leaves them out of "Seen by N" instead of waiting for a read that will never
   * be shown. Never contains the caller. Absent = nobody is hidden.
   */
  readonly readHidden?: ReadonlySet<string>;
}

/**
 * Who is in this conversation, how far each of them has read (FR-3.7, FR-9.2),
 * and what each of them is called (T10). This is the read side of the marks
 * `mark-read` moves — "seen by N" is a count over `lastReadSeq` across
 * `members`, not a second table and not a field repeated on every message.
 *
 * **Members only**, checked against the caller's own live membership row the
 * same way every other read here is (D-49, AGENTS rule 12): who is in a
 * conversation is not public, and a removed member must stop seeing it
 * immediately rather than when some replicated copy catches up.
 *
 * The split between live and departed is made here rather than in the store,
 * for the reason this comment used to only anticipate: the store's
 * `listMembers` is also what fan-out uses, and "who should still receive this"
 * and "whose name does the UI need" are now genuinely different questions.
 * `listMembersWithNames` answers the second; this function is what knows which
 * half of its answer is which.
 */
export const listMembers = async (
  ports: { memberships: MembershipRepository },
  input: ListMembersInput,
): Promise<Result<ConversationMembers, AppError>> => {
  const caller = await ports.memberships.find(input.conversationId, input.callerId);
  if (!caller.ok) return caller;
  if (caller.value === null || isDeleted(caller.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const named = await ports.memberships.listMembersWithNames(input.conversationId);
  if (!named.ok) return named;

  // FR-3.9, D-173: the cursors stay in the table; what this caller is shown is
  // filtered here. Reciprocal: a read position is shown only when both share.
  const viewerShows =
    named.value.find((entry) => entry.membership.userId === input.callerId)?.showReadReceipts ?? true;
  const readHidden = new Set<string>();
  const filtered = named.value.map((entry): NamedMembership => {
    if (entry.membership.userId === input.callerId) return entry;
    if (mayShowRead(viewerShows, entry.showReadReceipts ?? true)) return entry;
    readHidden.add(entry.membership.userId);
    return { ...entry, membership: { ...entry.membership, lastReadSeq: 0 } };
  });

  return ok({
    members: filtered.filter((entry) => !isDeleted(entry.membership)),
    formerMembers: filtered.filter((entry) => isDeleted(entry.membership)),
    readHidden,
  });
};
