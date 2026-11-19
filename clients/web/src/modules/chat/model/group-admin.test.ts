import { describe, expect, it } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberDto } from '@chat/contract/api/member';
import {
  addableFriends,
  groupPermissions,
  isValidGroupName,
  memberCount,
  memberActions,
  sortMembers,
} from './group-admin';

const conversation = (overrides: Partial<ConversationDto> = {}): ConversationDto => ({
  id: 'g',
  kind: 'group',
  name: 'G',
  avatarUrl: null,
  ownerId: 'owner',
  createdAt: '2026-09-28T00:00:00Z',
  lastMessageAt: null,
  lastMessagePreview: null,
  lastMessageSenderId: null,
  lastMessageSenderDisplayName: null,
  unreadCount: 0,
  peerUserId: null,
  peerDisplayName: null,
  ...overrides,
});

const member = (userId: string, role: MemberDto['role'] = 'member', displayName = userId): MemberDto => ({
  userId,
  role,
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  displayName,
});

const items = [member('owner', 'owner'), member('an'), member('binh')];

describe('groupPermissions — owner-only actions are offered only to the owner', () => {
  it('the owner may add and rename, and may not leave until they transfer', () => {
    const p = groupPermissions(conversation(), items, 'owner');
    expect(p).toEqual({
      isOwner: true,
      canAdd: true,
      canRename: true,
      canOfferLeave: true,
      leaveBlock: 'ownerMustTransfer',
    });
  });

  it('a member may leave and nothing else', () => {
    const p = groupPermissions(conversation(), items, 'an');
    expect(p).toMatchObject({ isOwner: false, canAdd: false, canRename: false, leaveBlock: null });
  });

  it('an owner alone in the group gets a different reason: there is nobody to transfer to', () => {
    expect(groupPermissions(conversation(), [member('owner', 'owner')], 'owner').leaveBlock).toBe(
      'ownerAlone',
    );
  });

  it('a direct conversation offers none of it', () => {
    const p = groupPermissions(conversation({ kind: 'direct', ownerId: null }), items, 'an');
    expect(p).toMatchObject({ isOwner: false, canAdd: false, canOfferLeave: false });
  });
});

describe('memberActions', () => {
  it('remove and make-owner are for the owner, on someone other than themself', () => {
    const owner = groupPermissions(conversation(), items, 'owner');
    expect(memberActions(owner, member('an'), 'owner')).toEqual({ canRemove: true, canMakeOwner: true });
    expect(memberActions(owner, member('owner', 'owner'), 'owner')).toEqual({
      canRemove: false,
      canMakeOwner: false,
    });
    const plain = groupPermissions(conversation(), items, 'an');
    expect(memberActions(plain, member('binh'), 'an')).toEqual({ canRemove: false, canMakeOwner: false });
  });
});

describe('sortMembers', () => {
  it('owner first, then you, then by name', () => {
    const sorted = sortMembers(
      [
        member('z', 'member', 'Zed'),
        member('me', 'member', 'Mai'),
        member('a', 'member', 'An'),
        member('owner', 'owner', 'Ông'),
      ],
      conversation(),
      'me',
    );
    expect(sorted.map((m) => m.userId)).toEqual(['owner', 'me', 'a', 'z']);
  });
});

describe('addableFriends', () => {
  it('drops current members only; a former member is a friend who can be added back', () => {
    const friends = [{ contactId: 'an' }, { contactId: 'chi' }, { contactId: 'left-earlier' }];
    expect(addableFriends(friends, items).map((f) => f.contactId)).toEqual(['chi', 'left-earlier']);
  });
});

describe('isValidGroupName', () => {
  it('is 1–60 characters after trimming', () => {
    expect(isValidGroupName('   ')).toBe(false);
    expect(isValidGroupName(' a ')).toBe(true);
    expect(isValidGroupName('x'.repeat(60))).toBe(true);
    expect(isValidGroupName('x'.repeat(61))).toBe(false);
  });
});

describe('QA-4: members not loaded yet is not an empty group (W-15)', () => {
  it('while members load, the owner gets no leave reason and no add, never "you are the only member"', () => {
    const p = groupPermissions(conversation(), undefined, 'owner');
    expect(p.leaveBlock).toBe('membersLoading');
    expect(p.leaveBlock).not.toBe('ownerAlone');
    expect(p.canAdd).toBe(false);
    expect(p.isOwner).toBe(true);
  });

  it('once loaded, the real reason appears', () => {
    expect(groupPermissions(conversation(), items, 'owner').leaveBlock).toBe('ownerMustTransfer');
  });

  it('a member may leave while members load: nothing about the list decides that', () => {
    expect(groupPermissions(conversation(), undefined, 'an').leaveBlock).toBeNull();
  });

  it('the count is null while loading, not 0', () => {
    expect(memberCount(undefined)).toBeNull();
    expect(memberCount([])).toBe(0);
    expect(memberCount(items)).toBe(3);
  });
});
