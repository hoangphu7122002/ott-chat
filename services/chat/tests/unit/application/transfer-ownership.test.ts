import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { transferOwnership } from '@chat/application/transfer-ownership.js';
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

describe('transferOwnership', () => {
  it('lets the owner transfer to an existing member', async () => {
    const ports = buildPorts();
    const result = await transferOwnership(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      newOwnerId: 'member-1',
    });

    expect(isOk(result)).toBe(true);
    const updated = await ports.conversations.findById('convo-1');
    expect(updated.ok && updated.value.ownerId).toBe('member-1');
  });

  it('refuses a non-owner', async () => {
    const ports = buildPorts();
    const result = await transferOwnership(ports, {
      conversationId: 'convo-1',
      callerId: 'member-1',
      newOwnerId: 'member-1',
    });
    expect(isErr(result)).toBe(true);
  });

  it('refuses transferring to someone who is not a member', async () => {
    const ports = buildPorts();
    const result = await transferOwnership(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      newOwnerId: 'stranger',
    });
    expect(isErr(result)).toBe(true);
  });

  it('D-121 — writes owner_transferred naming the new owner', async () => {
    const ports = buildPorts();
    await transferOwnership(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      newOwnerId: 'member-1',
    });

    expect(systemMessages(ports.messages).map((m) => m.system)).toEqual([
      { type: 'owner_transferred', actorId: 'owner-1', userId: 'member-1' },
    ]);
    expect(ports.events.published).toEqual([expect.objectContaining({ kind: 'system' })]);
  });

  it('D-121 — a refused transfer writes no line', async () => {
    const ports = buildPorts();
    await transferOwnership(ports, {
      conversationId: 'convo-1',
      callerId: 'member-1',
      newOwnerId: 'member-1',
    });
    expect(systemMessages(ports.messages)).toHaveLength(0);
  });
});
