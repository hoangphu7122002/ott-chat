import { describe, expect, it } from 'vitest';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createTestGroupConversation, db, testUserId } from './support.js';

const repository = createMembershipRepository(db);

describe('the membership repository: add + find', () => {
  it('finds a membership it just added', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();

    const added = await repository.add(conversationId, userId, { value: 'member' }, 0, new Date());
    const found = await repository.find(conversationId, userId);

    expect(added.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value?.conversationId).toBe(conversationId);
    expect(found.value?.userId).toBe(userId);
    expect(found.value?.role.value).toBe('member');
    expect(found.value?.joinedAtSeq).toBe(0);
    expect(found.value?.deletedAt).toBeNull();
  });

  it('is idempotent: re-adding a previously removed member revives the row', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await repository.add(conversationId, userId, { value: 'member' }, 0, new Date());
    await repository.remove(conversationId, userId, new Date());

    const revived = await repository.add(conversationId, userId, { value: 'owner' }, 5, new Date());
    const found = await repository.find(conversationId, userId);

    expect(revived.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value?.deletedAt).toBeNull();
    expect(found.value?.role.value).toBe('owner');
    expect(found.value?.joinedAtSeq).toBe(5);
  });
});

describe('the membership repository: find', () => {
  it('returns null, not an error, when there is no membership', async () => {
    const { id: conversationId } = await createTestGroupConversation();

    const result = await repository.find(conversationId, testUserId());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toBeNull();
  });
});

describe('the membership repository: remove + find/listMembers', () => {
  it('a soft-deleted membership is invisible to find', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await repository.add(conversationId, userId, { value: 'member' }, 0, new Date());

    const removed = await repository.remove(conversationId, userId, new Date());
    const found = await repository.find(conversationId, userId);

    expect(removed.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value).toBeNull();
  });

  it('a soft-deleted membership is invisible to listMembers', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const kept = testUserId();
    const removed = testUserId();
    await repository.add(conversationId, kept, { value: 'member' }, 0, new Date());
    await repository.add(conversationId, removed, { value: 'member' }, 0, new Date());

    await repository.remove(conversationId, removed, new Date());
    const result = await repository.listMembers(conversationId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const userIds = result.value.map((m) => m.userId);
    expect(userIds).toContain(kept);
    expect(userIds).not.toContain(removed);
  });
});
