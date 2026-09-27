import { err, forbidden, ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted, type Membership } from '@chat/domain/membership.js';
import type { MembershipRepository, UserDirectory } from './ports.js';

export interface ListMembersInput {
  readonly conversationId: string;
  readonly callerId: string;
}

/**
 * Who is in this conversation, and how far each of them has read (FR-3.7,
 * FR-9.2). This is the read side of the marks `mark-read` moves — "seen by N"
 * is a count over `lastReadSeq` across these rows, not a second table and not
 * a field repeated on every message.
 *
 * **Members only**, checked against the caller's own live membership row the
 * same way every other read here is (D-49, AGENTS rule 12): who is in a
 * conversation is not public, and a removed member must stop seeing it
 * immediately rather than when some replicated copy catches up.
 *
 * Soft-deleted memberships are filtered out here rather than in the store —
 * the store's `listMembers` is also what fan-out uses, and "who should still
 * receive this" and "who does the UI show" have been the same question so far
 * only because nothing has needed them to differ.
 */
/**
 * A member as the UI shows one: the membership, plus the name they go by
 * right now (FR-1.3 — "the new name appears in every conversation"). `null`
 * when no directory is wired, or the profile is gone.
 */
export type ListedMember = Membership & { readonly displayName: string | null };

export const listMembers = async (
  ports: { memberships: MembershipRepository; directory?: UserDirectory },
  input: ListMembersInput,
): Promise<Result<ListedMember[], AppError>> => {
  const caller = await ports.memberships.find(input.conversationId, input.callerId);
  if (!caller.ok) return caller;
  if (caller.value === null || isDeleted(caller.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const members = await ports.memberships.listMembers(input.conversationId);
  if (!members.ok) return members;

  const live = members.value.filter((member) => !isDeleted(member));

  // Names are a courtesy, not an authorisation input: a directory that is
  // absent or failing leaves the list nameless rather than failing it.
  const names =
    ports.directory === undefined ? undefined : await ports.directory.displayNames(live.map((m) => m.userId));
  const byId = names?.ok === true ? names.value : new Map<string, string>();

  return ok(live.map((member) => ({ ...member, displayName: byId.get(member.userId) ?? null })));
};
