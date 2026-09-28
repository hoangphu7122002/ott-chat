import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { renameGroup } from '@chat/application/rename-group.js';
import { FakeConversationRepository } from '@chat/tests/unit/fakes.js';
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

describe('renameGroup', () => {
  it('lets the owner rename the group', async () => {
    const conversations = new FakeConversationRepository([group]);
    const result = await renameGroup(
      { conversations },
      { conversationId: 'convo-1', callerId: 'owner-1', name: 'Film club' },
    );

    expect(isOk(result)).toBe(true);
    const updated = await conversations.findById('convo-1');
    expect(updated.ok && updated.value.groupName?.value).toBe('Film club');
  });

  it('refuses a non-owner', async () => {
    const conversations = new FakeConversationRepository([group]);
    const result = await renameGroup(
      { conversations },
      { conversationId: 'convo-1', callerId: 'member-1', name: 'Film club' },
    );
    expect(isErr(result)).toBe(true);
  });

  it('rejects an invalid name', async () => {
    const conversations = new FakeConversationRepository([group]);
    const result = await renameGroup(
      { conversations },
      { conversationId: 'convo-1', callerId: 'owner-1', name: '' },
    );
    expect(isErr(result)).toBe(true);
  });
});
