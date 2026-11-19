import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { addMember } from '@chat/application/add-member.js';
import { leaveGroup } from '@chat/application/leave-group.js';
import { readHistory } from '@chat/application/read-history.js';
import { sendMessage } from '@chat/application/send-message.js';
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

const memberships = (floor = 1): Membership[] => [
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
    joinedAtSeq: floor,
    lastReadSeq: 0,
    lastDeliveredSeq: 0,
    deletedAt: null,
  },
];

const buildPorts = (floor = 1) =>
  groupChangePorts(
    {
      conversations: new FakeConversationRepository([group]),
      memberships: new FakeMembershipRepository(memberships(floor)),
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

  describe('D-163 — a former member reads what was said while they were in, read-only', () => {
    const say = (ports: ReturnType<typeof buildPorts>, senderId: string, n: number) =>
      ports.messages.send('convo-1', senderId, { value: 'text' }, `m${n}`, `c${n}`, NOW);

    it('after leaving: reads up to the moment of leaving, nothing newer, and cannot send (BUG-015)', async () => {
      const ports = buildPorts(0);
      await say(ports, 'owner-1', 1);
      await say(ports, 'member-1', 2);
      ports.memberships.head = 2;
      await leaveGroup(ports, { conversationId: 'convo-1', userId: 'member-1' });
      await say(ports, 'owner-1', 3);

      const history = await readHistory(ports, {
        conversationId: 'convo-1',
        callerId: 'member-1',
        beforeSeq: null,
        limit: 50,
      });
      expect(history.ok && history.value.messages.map((m) => m.seq)).toEqual([2, 1]);

      const sent = await sendMessage(ports, {
        conversationId: 'convo-1',
        senderId: 'member-1',
        kind: 'text',
        body: 'hello?',
        clientMsgId: 'late',
      });
      expect(!sent.ok && sent.error.code).toBe('FORBIDDEN');
    });

    it('after rejoining: sees the old messages and the ones sent while away, on the original floor', async () => {
      const ports = buildPorts(0);
      await say(ports, 'owner-1', 1);
      ports.memberships.head = 1;
      await leaveGroup(ports, { conversationId: 'convo-1', userId: 'member-1' });
      await say(ports, 'owner-1', 3);
      await say(ports, 'owner-1', 4);
      ports.memberships.head = 5;
      await addMember(ports, { conversationId: 'convo-1', callerId: 'owner-1', targetUserId: 'member-1' });

      const history = await readHistory(ports, {
        conversationId: 'convo-1',
        callerId: 'member-1',
        beforeSeq: null,
        limit: 50,
      });
      const seqs = history.ok ? history.value.messages.map((m) => m.seq) : [];
      expect(seqs).toContain(4);
      expect(seqs).toContain(3);
      expect(seqs).toContain(1);

      const membership = await ports.memberships.find('convo-1', 'member-1');
      expect(membership.ok && membership.value).toMatchObject({ joinedAtSeq: 0, leftAtSeq: null });
      // The gap is history, not news: it does not count as unread.
      expect(membership.ok && membership.value?.lastReadSeq).toBe(5);
    });
  });
});
