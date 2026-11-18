import { describe, expect, it } from 'vitest';
import { isErr, isOk, ok } from '@ott/kernel';
import { getPinnedMessage, pinMessage, unpinMessage } from '@chat/application/pin-message.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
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

const member = (userId: string, joinedAtSeq = 0): Membership => ({
  conversationId: 'convo-1',
  userId,
  role: { value: userId === 'owner-1' ? 'owner' : 'member' },
  joinedAtSeq,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
});

const setup = async (conversation: Conversation = group) => {
  const conversations = new FakeConversationRepository([conversation]);
  const memberships = new FakeMembershipRepository([
    member('owner-1'),
    member('member-1'),
    member('late-1', 2),
  ]);
  const messages = new FakeMessageRepository();
  const first = await messages.send('convo-1', 'owner-1', { value: 'text' }, 'one', 'c-1', NOW);
  const second = await messages.send('convo-1', 'owner-1', { value: 'text' }, 'two', 'c-2', NOW);
  if (!first.ok || !second.ok) throw new Error('setup');
  const ports = groupChangePorts({ conversations, memberships, messages });
  return { ports, conversations, messages, first: first.value, second: second.value };
};

const pinnedId = async (conversations: FakeConversationRepository) => {
  const found = await conversations.findById('convo-1');
  return found.ok ? (found.value.pinnedMessageId ?? null) : 'error';
};

describe('pinMessage', () => {
  it('lets any member, not only the owner, pin — and says so in the thread', async () => {
    const { ports, conversations, first } = await setup();
    const result = await pinMessage(ports, {
      conversationId: 'convo-1',
      callerId: 'member-1',
      messageId: first.id,
    });

    expect(isOk(result)).toBe(true);
    expect(await pinnedId(conversations)).toBe(first.id);
    expect(systemMessages(ports.messages).map((m) => m.system)).toEqual([
      { type: 'message_pinned', actorId: 'member-1', messageId: first.id },
    ]);
    expect(ports.events.published).toHaveLength(1);
  });

  it('replaces the previous pin: one pin per conversation', async () => {
    const { ports, conversations, first, second } = await setup();
    await pinMessage(ports, { conversationId: 'convo-1', callerId: 'owner-1', messageId: first.id });
    await pinMessage(ports, { conversationId: 'convo-1', callerId: 'owner-1', messageId: second.id });
    expect(await pinnedId(conversations)).toBe(second.id);
  });

  it('writes nothing when the message is already the pinned one', async () => {
    const { ports, first } = await setup();
    await pinMessage(ports, { conversationId: 'convo-1', callerId: 'owner-1', messageId: first.id });
    await pinMessage(ports, { conversationId: 'convo-1', callerId: 'member-1', messageId: first.id });
    expect(systemMessages(ports.messages)).toHaveLength(1);
  });

  it('refuses a non-member', async () => {
    const { ports, first, conversations } = await setup();
    const result = await pinMessage(ports, {
      conversationId: 'convo-1',
      callerId: 'stranger',
      messageId: first.id,
    });
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
    expect(await pinnedId(conversations)).toBeNull();
  });

  it('refuses a message from before the caller joined (FR-2.3)', async () => {
    const { ports, first } = await setup();
    const result = await pinMessage(ports, {
      conversationId: 'convo-1',
      callerId: 'late-1',
      messageId: first.id,
    });
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('refuses a message of another conversation', async () => {
    const { ports, messages } = await setup();
    const other = await messages.send('elsewhere', 'owner-1', { value: 'text' }, 'x', 'c-9', NOW);
    if (!other.ok) throw new Error('setup');
    const result = await pinMessage(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      messageId: other.value.id,
    });
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('refuses a retracted message and a system line', async () => {
    const { ports, messages, first } = await setup();
    await messages.retract(first.id, 'owner-1', null, NOW);
    const retracted = await pinMessage(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      messageId: first.id,
    });
    expect(!retracted.ok && retracted.error.code).toBe('INVALID');

    const line = await messages.appendSystem('convo-1', { type: 'avatar_changed', actorId: 'owner-1' }, NOW);
    if (!line.ok) throw new Error('setup');
    const system = await pinMessage(ports, {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      messageId: line.value.id,
    });
    expect(!system.ok && system.error.code).toBe('INVALID');
  });

  it('refuses across a block in a direct conversation', async () => {
    const direct: Conversation = {
      ...group,
      kind: { value: 'direct' },
      directKey: 'member-1:owner-1',
      groupName: null,
      ownerId: null,
    };
    const { ports, first } = await setup(direct);
    const result = await pinMessage(
      { ...ports, blocks: { blockedBetween: async () => ok(true) } },
      { conversationId: 'convo-1', callerId: 'owner-1', messageId: first.id },
    );
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
  });
});

describe('unpinMessage', () => {
  it('lets any member unpin, with a line', async () => {
    const { ports, conversations, first } = await setup();
    await pinMessage(ports, { conversationId: 'convo-1', callerId: 'owner-1', messageId: first.id });
    const result = await unpinMessage(ports, { conversationId: 'convo-1', callerId: 'member-1' });

    expect(isOk(result)).toBe(true);
    expect(await pinnedId(conversations)).toBeNull();
    expect(systemMessages(ports.messages).map((m) => m.system?.type)).toEqual([
      'message_pinned',
      'message_unpinned',
    ]);
  });

  it('says nothing when nothing was pinned', async () => {
    const { ports } = await setup();
    const result = await unpinMessage(ports, { conversationId: 'convo-1', callerId: 'member-1' });
    expect(isOk(result)).toBe(true);
    expect(systemMessages(ports.messages)).toHaveLength(0);
  });

  it('refuses a non-member', async () => {
    const { ports } = await setup();
    expect(isErr(await unpinMessage(ports, { conversationId: 'convo-1', callerId: 'stranger' }))).toBe(true);
  });
});

describe('getPinnedMessage', () => {
  it('returns the pinned message', async () => {
    const { ports, first } = await setup();
    await pinMessage(ports, { conversationId: 'convo-1', callerId: 'owner-1', messageId: first.id });
    const result = await getPinnedMessage(ports, { conversationId: 'convo-1', callerId: 'member-1' });
    expect(result.ok && result.value?.id).toBe(first.id);
  });

  it('FR-5.12 — shows the pinned message as it was edited: the pin reads the message, it keeps no copy', async () => {
    const { ports, messages, first } = await setup();
    await pinMessage(ports, { conversationId: 'convo-1', callerId: 'owner-1', messageId: first.id });
    await messages.edit(first.id, 'one, corrected', [], NOW);

    const result = await getPinnedMessage(ports, { conversationId: 'convo-1', callerId: 'member-1' });

    expect(result.ok && result.value?.body).toBe('one, corrected');
    expect(result.ok && result.value?.editedAt).toEqual(NOW);
  });

  it('is null when nothing is pinned', async () => {
    const { ports } = await setup();
    const result = await getPinnedMessage(ports, { conversationId: 'convo-1', callerId: 'member-1' });
    expect(result.ok && result.value).toBeNull();
  });

  it('is null once the pinned message is retracted — a pin must not show withdrawn content', async () => {
    const { ports, messages, first } = await setup();
    await pinMessage(ports, { conversationId: 'convo-1', callerId: 'owner-1', messageId: first.id });
    await messages.retract(first.id, 'owner-1', null, NOW);
    const result = await getPinnedMessage(ports, { conversationId: 'convo-1', callerId: 'member-1' });
    expect(result.ok && result.value).toBeNull();
  });

  it('is null for a member who joined after the pinned message (FR-2.3)', async () => {
    const { ports, first } = await setup();
    await pinMessage(ports, { conversationId: 'convo-1', callerId: 'owner-1', messageId: first.id });
    const result = await getPinnedMessage(ports, { conversationId: 'convo-1', callerId: 'late-1' });
    expect(result.ok && result.value).toBeNull();
  });

  it('refuses a non-member', async () => {
    const { ports } = await setup();
    const result = await getPinnedMessage(ports, { conversationId: 'convo-1', callerId: 'stranger' });
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
  });
});
