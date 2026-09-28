import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { changeGroupAvatar } from '@chat/application/change-group-avatar.js';
import { FakeConversationRepository, groupChangePorts, systemMessages } from '@chat/tests/unit/fakes.js';
import type { Conversation } from '@chat/domain/conversation.js';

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

const URL_A = 'https://example.com/a.png';

describe('changeGroupAvatar (FR-2.6)', () => {
  it('lets the owner set the avatar', async () => {
    const conversations = new FakeConversationRepository([group]);
    const result = await changeGroupAvatar(groupChangePorts({ conversations }), {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      avatarUrl: URL_A,
    });

    expect(isOk(result)).toBe(true);
    const updated = await conversations.findById('convo-1');
    expect(updated.ok && updated.value.avatarUrl).toBe(URL_A);
  });

  it('refuses a non-owner', async () => {
    const conversations = new FakeConversationRepository([group]);
    const result = await changeGroupAvatar(groupChangePorts({ conversations }), {
      conversationId: 'convo-1',
      callerId: 'member-1',
      avatarUrl: URL_A,
    });
    expect(isErr(result) && result.error.code).toBe('FORBIDDEN');
  });

  it('refuses a value that is not a URL', async () => {
    const conversations = new FakeConversationRepository([group]);
    const result = await changeGroupAvatar(groupChangePorts({ conversations }), {
      conversationId: 'convo-1',
      callerId: 'owner-1',
      avatarUrl: 'nope',
    });
    expect(isErr(result)).toBe(true);
  });

  it('D-121 — writes avatar_changed (no URL in it), and publishes it', async () => {
    const ports = groupChangePorts({ conversations: new FakeConversationRepository([group]) });
    await changeGroupAvatar(ports, { conversationId: 'convo-1', callerId: 'owner-1', avatarUrl: URL_A });

    expect(systemMessages(ports.messages).map((m) => m.system)).toEqual([
      { type: 'avatar_changed', actorId: 'owner-1' },
    ]);
    expect(ports.events.published).toEqual([expect.objectContaining({ kind: 'system' })]);
  });

  it('D-121 — clearing the avatar is a change too', async () => {
    const ports = groupChangePorts({ conversations: new FakeConversationRepository([group]) });
    await changeGroupAvatar(ports, { conversationId: 'convo-1', callerId: 'owner-1', avatarUrl: null });
    expect(systemMessages(ports.messages)).toHaveLength(1);
  });

  it('D-121 — a refused change writes no line', async () => {
    const ports = groupChangePorts({ conversations: new FakeConversationRepository([group]) });
    await changeGroupAvatar(ports, { conversationId: 'convo-1', callerId: 'member-1', avatarUrl: URL_A });
    expect(systemMessages(ports.messages)).toHaveLength(0);
  });
});
