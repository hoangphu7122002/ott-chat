import { describe, expect, it } from 'vitest';
import { fixedClock, isErr, isOk } from '@ott/kernel';
import { addMember } from '@chat/application/add-member.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
} from '@chat/tests/unit/fakes.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const group: Conversation = {
  id: 'convo-1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Book club' },
  avatarUrl: null,
  ownerId: 'owner-1',
  createdAt: NOW,
  deletedAt: null,
};

const ownerMembership: Membership = {
  conversationId: 'convo-1',
  userId: 'owner-1',
  role: { value: 'owner' },
  joinedAtSeq: 1,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
};

const buildPorts = () => ({
  conversations: new FakeConversationRepository([group]),
  memberships: new FakeMembershipRepository([ownerMembership]),
  messages: new FakeMessageRepository(),
  clock: fixedClock(NOW),
});

describe('addMember', () => {
  it('lets the owner add a member', async () => {
    const ports = buildPorts();
    const result = await addMember(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      targetUserId: 'member-1',
    });

    expect(isOk(result)).toBe(true);
    const membership = await ports.memberships.find('convo-1', 'member-1');
    expect(membership.ok && membership.value?.role.value).toBe('member');
  });

  it('refuses a non-owner', async () => {
    const ports = buildPorts();
    const result = await addMember(ports, {
      conversationId: 'convo-1',
      callerId: 'member-1',
      targetUserId: 'member-2',
    });
    expect(isErr(result)).toBe(true);
  });

  it('sets joinedAtSeq to the head at the moment of joining, not the start and not one past it (#56)', async () => {
    const ports = buildPorts();
    await ports.messages.send('convo-1', 'owner-1', { value: 'text' }, 'hi', 'msg-1', NOW);
    await ports.messages.send('convo-1', 'owner-1', { value: 'text' }, 'again', 'msg-2', NOW);

    await addMember(ports, { conversationId: 'convo-1', callerId: 'owner-1', targetUserId: 'member-1' });

    const membership = await ports.memberships.find('convo-1', 'member-1');
    expect(membership.ok && membership.value?.joinedAtSeq).toBe(2);
  });

  it('re-adding an existing member is a no-op: their history floor does not move (FR-2.3)', async () => {
    const ports = buildPorts();
    await addMember(ports, { conversationId: 'convo-1', callerId: 'owner-1', targetUserId: 'member-1' });
    const before = await ports.memberships.find('convo-1', 'member-1');
    await ports.messages.send('convo-1', 'owner-1', { value: 'text' }, 'hi', 'c-1', NOW);

    const again = await addMember(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      targetUserId: 'member-1',
    });

    expect(isOk(again)).toBe(true);
    const after = await ports.memberships.find('convo-1', 'member-1');
    expect(after.ok && after.value?.joinedAtSeq).toBe(before.ok && before.value?.joinedAtSeq);
  });

  it('the owner re-adding themself stays the owner', async () => {
    const ports = buildPorts();
    const result = await addMember(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      targetUserId: 'owner-1',
    });

    expect(isOk(result)).toBe(true);
    const owner = await ports.memberships.find('convo-1', 'owner-1');
    expect(owner.ok && owner.value?.role.value).toBe('owner');
  });
});
