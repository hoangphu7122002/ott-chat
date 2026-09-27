import { describe, expect, it } from 'vitest';
import { ok } from '@ott/kernel';
import { listConversations } from '@chat/application/list-conversations.js';
import { FakeConversationRepository } from '@chat/tests/unit/fakes.js';
import type { Conversation } from '@chat/domain/conversation.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const group = (id: string, deletedAt: Date | null = null): Conversation => ({
  id,
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Group ' + id },
  avatarUrl: null,
  ownerId: 'owner-1',
  createdAt: NOW,
  deletedAt,
});

describe('listConversations', () => {
  it('lists only conversations the user belongs to', async () => {
    const conversations = new FakeConversationRepository([group('a'), group('b')]);
    conversations.seedMember('a', 'user-1');

    const result = await listConversations({ conversations }, { userId: 'user-1' });

    expect(result.ok && result.value.map((c) => c.conversation.id)).toEqual(['a']);
  });

  it('excludes soft-deleted conversations', async () => {
    const conversations = new FakeConversationRepository([group('a', NOW)]);
    conversations.seedMember('a', 'user-1');

    const result = await listConversations({ conversations }, { userId: 'user-1' });

    expect(result.ok && result.value).toEqual([]);
  });

  it('carries the caller’s unread count per conversation, 0 where there is none (FR-8.1)', async () => {
    const conversations = new FakeConversationRepository([group('a'), group('b')]);
    conversations.seedMember('a', 'user-1');
    conversations.seedMember('b', 'user-1');
    const unread = { unreadCounts: async () => ok(new Map([['a', 3]])) };

    const result = await listConversations({ conversations, unread }, { userId: 'user-1' });

    const counts = result.ok
      ? Object.fromEntries(result.value.map((c) => [c.conversation.id, c.unreadCount]))
      : {};
    expect(counts).toEqual({ a: 3, b: 0 });
  });
});
