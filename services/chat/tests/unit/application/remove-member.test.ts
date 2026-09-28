import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { removeMember } from '@chat/application/remove-member.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  groupChangePorts,
  systemMessages,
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

const memberships = (): Membership[] => [
  {
    conversationId: 'convo-1',
    userId: 'owner-1',
    role: { value: 'owner' },
    joinedAtSeq: 1,
    lastReadSeq: 0,
    lastDeliveredSeq: 0,
    deletedAt: null,
  },
  {
    conversationId: 'convo-1',
    userId: 'member-1',
    role: { value: 'member' },
    joinedAtSeq: 1,
    lastReadSeq: 0,
    lastDeliveredSeq: 0,
    deletedAt: null,
  },
];

const buildPorts = () =>
  groupChangePorts(
    {
      conversations: new FakeConversationRepository([group]),
      memberships: new FakeMembershipRepository(memberships()),
    },
    NOW,
  );

describe('removeMember', () => {
  it('lets the owner remove a member, immediately', async () => {
    const ports = buildPorts();
    const result = await removeMember(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      targetUserId: 'member-1',
    });

    expect(isOk(result)).toBe(true);
    const membership = await ports.memberships.find('convo-1', 'member-1');
    expect(membership.ok && membership.value?.deletedAt).not.toBeNull();
  });

  it('refuses a non-owner', async () => {
    const ports = buildPorts();
    const result = await removeMember(ports, {
      conversationId: 'convo-1',
      callerId: 'member-1',
      targetUserId: 'owner-1',
    });
    expect(isErr(result)).toBe(true);
  });

  it('refuses the owner removing themself', async () => {
    const ports = buildPorts();
    const result = await removeMember(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      targetUserId: 'owner-1',
    });
    expect(isErr(result)).toBe(true);
  });

  it('D-121 — writes member_removed naming who was removed and by whom', async () => {
    const ports = buildPorts();
    await removeMember(ports, { conversationId: 'convo-1', callerId: 'owner-1', targetUserId: 'member-1' });

    expect(systemMessages(ports.messages).map((m) => m.system)).toEqual([
      { type: 'member_removed', actorId: 'owner-1', userId: 'member-1' },
    ]);
    expect(ports.events.published).toEqual([
      expect.objectContaining({ kind: 'system', senderId: 'owner-1' }),
    ]);
  });

  it('D-121 — a refused removal writes no line', async () => {
    const ports = buildPorts();
    await removeMember(ports, { conversationId: 'convo-1', callerId: 'member-1', targetUserId: 'owner-1' });
    expect(systemMessages(ports.messages)).toHaveLength(0);
    expect(ports.events.published).toHaveLength(0);
  });
});
