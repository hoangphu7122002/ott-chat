import type { MemberDto } from '@chat/contract/api/member';

/**
 * The name a message's sender is shown by (FR-1.3) — whatever their profile
 * says now, taken from the members list, which the server builds from
 * `identity.profiles` at request time. `null` while the members have not
 * loaded, or for a sender who is no longer a member or has no profile: the
 * bubble then shows no name rather than an id.
 */
export function senderName(members: readonly MemberDto[], senderId: string): string | null {
  return members.find((member) => member.userId === senderId)?.displayName ?? null;
}
