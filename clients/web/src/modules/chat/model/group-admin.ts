import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberDto } from '@chat/contract/api/member';

/**
 * Who may do what to a group, as the info drawer shows it (C1, FR-2.3–2.7).
 *
 * The server decides, and it answers 403/409 whatever the client shows. These
 * functions only decide what to **offer**, so an ordinary member never sees a
 * control that can only fail. Pure (ADR-007 §1).
 *
 * `members` is always `MemberPageDto.items`, who is in the group now.
 * `formerMembers` never reaches these functions: somebody who left can be
 * neither removed nor made owner, and is not counted (plan §4).
 */

/** A group's name: 1–60 characters after trimming (`services/chat/.../domain/group-name.ts`). */
export const GROUP_NAME_MAX = 60;

export function isValidGroupName(name: string): boolean {
  const length = name.trim().length;
  return length >= 1 && length <= GROUP_NAME_MAX;
}

/**
 * Why the caller cannot leave, or `null` when they can. The owner must hand
 * the group to somebody first (FR-2.5, `leave-group.ts` answers 409). When
 * nobody else is left to take it, the reason is different: they have to add
 * somebody before they can transfer.
 */
export type LeaveBlock = 'ownerMustTransfer' | 'ownerAlone' | 'membersLoading' | null;

export interface GroupPermissions {
  readonly isOwner: boolean;
  readonly canAdd: boolean;
  readonly canRename: boolean;
  /** Whether to offer the leave action at all. Only a group can be left. */
  readonly canOfferLeave: boolean;
  /**
   * `membersLoading`: the owner can't leave either way, but which of the two
   * reasons applies depends on who else is in the group, and that isn't known
   * yet. Leave stays disabled with no reason shown. A reason computed from
   * an empty list would say "you are the only member" (QA-4). That's W-15's
   * mistake again: "not loaded" read as "empty".
   */
  readonly leaveBlock: LeaveBlock;
}

export function isGroupOwner(conversation: ConversationDto, me: string): boolean {
  return conversation.kind === 'group' && conversation.ownerId === me;
}

/**
 * `members` is `undefined` until the members page has arrived. That's
 * different from `[]`, and nothing here may treat one as the other (QA-4,
 * W-15). Until members are known, "add" isn't offered either, because who
 * can still be added depends on who is already in the group.
 */
export function groupPermissions(
  conversation: ConversationDto,
  members: readonly MemberDto[] | undefined,
  me: string,
): GroupPermissions {
  const isGroup = conversation.kind === 'group';
  const isOwner = isGroupOwner(conversation, me);
  const loaded = members !== undefined;
  const someoneElse = members?.some((member) => member.userId !== me) ?? false;
  return {
    isOwner,
    canAdd: isOwner && loaded,
    canRename: isOwner,
    canOfferLeave: isGroup,
    leaveBlock: !isOwner
      ? null
      : !loaded
        ? 'membersLoading'
        : someoneElse
          ? 'ownerMustTransfer'
          : 'ownerAlone',
  };
}

/** The members heading's count, or `null` while members are loading. Never 0 for "not known yet". */
export function memberCount(members: readonly MemberDto[] | undefined): number | null {
  return members === undefined ? null : members.length;
}

/** Remove and "make owner" are owner-only, and never on yourself. The target must be a current member. */
export function memberActions(
  permissions: GroupPermissions,
  target: MemberDto,
  me: string,
): { readonly canRemove: boolean; readonly canMakeOwner: boolean } {
  const allowed = permissions.isOwner && target.userId !== me;
  return { canRemove: allowed, canMakeOwner: allowed };
}

/**
 * Members in the order the drawer lists them: the owner first, then you, then
 * everyone else by name. Only `items`; a former member is never listed here.
 */
export function sortMembers(
  members: readonly MemberDto[],
  conversation: ConversationDto,
  me: string,
  locale = 'vi',
): readonly MemberDto[] {
  const rank = (member: MemberDto): number =>
    member.userId === conversation.ownerId || member.role === 'owner' ? 0 : member.userId === me ? 1 : 2;
  return [...members].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.displayName ?? '').localeCompare(b.displayName ?? '', locale, { sensitivity: 'base' }),
  );
}

/** A friend who can be added: not already a current member. A former member can be added back. */
export function addableFriends<T extends { readonly contactId: string }>(
  friends: readonly T[],
  members: readonly MemberDto[],
): readonly T[] {
  const inGroup = new Set(members.map((member) => member.userId));
  return friends.filter((friend) => !inGroup.has(friend.contactId));
}
