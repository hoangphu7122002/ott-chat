import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { leaveGroup } from '@chat/application/leave-group.js';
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

describe('leaveGroup', () => {
  it('lets a plain member leave', async () => {
    const ports = buildPorts();
    const result = await leaveGroup(ports, { conversationId: 'convo-1', userId: 'member-1' });
    expect(isOk(result)).toBe(true);
  });

  it('refuses the owner leaving without transferring first', async () => {
    const ports = buildPorts();
    const result = await leaveGroup(ports, { conversationId: 'convo-1', userId: 'owner-1' });
    expect(isErr(result)).toBe(true);

    const membership = await ports.memberships.find('convo-1', 'owner-1');
    expect(membership.ok && membership.value?.deletedAt).toBeNull();
  });

  it('D-121 — writes member_left with the leaver as actor, and publishes it', async () => {
    const ports = buildPorts();
    await leaveGroup(ports, { conversationId: 'convo-1', userId: 'member-1' });

    const lines = systemMessages(ports.messages);
    expect(lines.map((m) => m.system)).toEqual([{ type: 'member_left', actorId: 'member-1' }]);
    expect(lines[0]?.senderId).toBe('member-1');
    expect(ports.events.published).toEqual([expect.objectContaining({ kind: 'system' })]);
  });

  it('D-121 — the owner refused: no line', async () => {
    const ports = buildPorts();
    await leaveGroup(ports, { conversationId: 'convo-1', userId: 'owner-1' });
    expect(systemMessages(ports.messages)).toHaveLength(0);
  });
});
