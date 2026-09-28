import { describe, expect, it } from 'vitest';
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

const spokeAt = (iso: string) => ({
  senderId: 'user-2',
  senderDisplayName: 'Bình',
  kind: { value: 'text' } as const,
  body: 'hello',
  retracted: false,
  createdAt: new Date(iso),
});

const direct = (id: string): Conversation => ({
  id,
  kind: { value: 'direct' },
  directKey: `user-1:${id}`,
  groupName: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: NOW,
  deletedAt: null,
});

describe('listConversations', () => {
  it('lists only conversations the user belongs to', async () => {
    const conversations = new FakeConversationRepository([group('a'), group('b')]);
    conversations.seedMember('a', 'user-1');

    const result = await listConversations({ conversations }, { userId: 'user-1' });

    expect(result.ok && result.value.map((entry) => entry.conversation.id)).toEqual(['a']);
  });

  it('excludes soft-deleted conversations', async () => {
    const conversations = new FakeConversationRepository([group('a', NOW)]);
    conversations.seedMember('a', 'user-1');

    const result = await listConversations({ conversations }, { userId: 'user-1' });

    expect(result.ok && result.value).toEqual([]);
  });

  it('carries the summary the repository computed for this caller', async () => {
    const conversations = new FakeConversationRepository([group('a')]);
    conversations.seedMember('a', 'user-1');
    conversations.seedSummary('a', spokeAt('2026-02-01T09:00:00Z'), 4);

    const result = await listConversations({ conversations }, { userId: 'user-1' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0]?.unreadCount).toBe(4);
    expect(result.value[0]?.lastMessage?.createdAt.toISOString()).toBe('2026-02-01T09:00:00.000Z');
  });

  it('carries the direct peer the repository resolved, and none for a group', async () => {
    // T10. A direct conversation is named by whoever the other person is, which
    // the store resolves per caller; the use case must pass it through
    // untouched rather than deciding anything about it here.
    const conversations = new FakeConversationRepository([direct('d'), group('g')]);
    conversations.seedMember('d', 'user-1');
    conversations.seedMember('g', 'user-1');
    conversations.seedDirectPeer('d', { userId: 'user-2', displayName: 'Bình', avatarUrl: null });

    const result = await listConversations({ conversations }, { userId: 'user-1' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = new Map(result.value.map((entry) => [entry.conversation.id, entry.directPeer]));
    expect(byId.get('d')).toEqual({ userId: 'user-2', displayName: 'Bình', avatarUrl: null });
    expect(byId.get('g')).toBeNull();
  });

  it('keeps the repository order — a conversation nobody has spoken in sorts last', async () => {
    const conversations = new FakeConversationRepository([group('quiet'), group('busy')]);
    conversations.seedMember('quiet', 'user-1');
    conversations.seedMember('busy', 'user-1');
    conversations.seedSummary('busy', spokeAt('2026-02-01T09:00:00Z'));

    const result = await listConversations({ conversations }, { userId: 'user-1' });

    expect(result.ok && result.value.map((entry) => entry.conversation.id)).toEqual(['busy', 'quiet']);
  });
});
