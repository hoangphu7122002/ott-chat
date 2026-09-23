import { describe, expect, it } from 'vitest';
import { fixedClock, isErr, isOk } from '@ott/kernel';
import { sendMessage } from '@chat/application/send-message.js';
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
  ownerId: 'owner-1',
  createdAt: NOW,
  deletedAt: null,
};

const memberMembership: Membership = {
  conversationId: 'convo-1',
  userId: 'member-1',
  role: { value: 'member' },
  joinedAtSeq: 1,
  deletedAt: null,
};

const buildPorts = () => ({
  conversations: new FakeConversationRepository([group]),
  memberships: new FakeMembershipRepository([memberMembership]),
  messages: new FakeMessageRepository(),
  clock: fixedClock(NOW),
});

const send = (ports: ReturnType<typeof buildPorts>, clientMsgId: string, senderId = 'member-1') =>
  sendMessage(ports, { conversationId: 'convo-1', senderId, kind: 'text', body: 'hi', clientMsgId });

describe('sendMessage', () => {
  it('lets a member send a message', async () => {
    const ports = buildPorts();
    const result = await send(ports, 'client-msg-1');
    expect(isOk(result)).toBe(true);
    expect(result.ok && result.value.seq).toBe(1);
  });

  it('refuses someone who is not a member', async () => {
    const ports = buildPorts();
    const result = await send(ports, 'client-msg-1', 'stranger');
    expect(isErr(result)).toBe(true);
  });

  it('a resend with the same clientMsgId returns the original, not a duplicate', async () => {
    const ports = buildPorts();
    const first = await send(ports, 'client-msg-1');
    const second = await send(ports, 'client-msg-1');

    if (!first.ok || !second.ok) throw new Error('expected ok');
    expect(second.value.id).toBe(first.value.id);
    expect(second.value.seq).toBe(first.value.seq);
  });

  it('rejects an invalid message kind', async () => {
    const ports = buildPorts();
    const result = await sendMessage(ports, {
      conversationId: 'convo-1',
      senderId: 'member-1',
      kind: 'sticker',
      body: 'hi',
      clientMsgId: 'client-msg-1',
    });
    expect(isErr(result)).toBe(true);
  });
});
