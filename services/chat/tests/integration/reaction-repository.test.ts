import { describe, expect, it } from 'vitest';
import { createReactionRepository } from '@chat/adapters/outbound/store/reaction-repository.js';
import { createTestGroupConversation, createTestMessage, db, sql, testUserId } from './support.js';

const repository = createReactionRepository(db);

const countRows = async (messageId: string, userId: string): Promise<number> => {
  const rows = await sql<{ count: string }[]>`
    select count(*)::text as count from chat.reactions
     where message_id = ${messageId} and user_id = ${userId}`;
  return Number(rows[0]?.count ?? '0');
};

describe('the reaction repository: set is one upsert (D-105)', () => {
  it('a second tap replaces the first — one row, not two', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const { id: messageId } = await createTestMessage(conversationId);
    const userId = testUserId();

    const first = await repository.set(messageId, userId, 'heart', new Date());
    const second = await repository.set(messageId, userId, 'laugh', new Date());

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(await countRows(messageId, userId)).toBe(1);

    const rows = await sql<{ reaction: string }[]>`
      select reaction from chat.reactions where message_id = ${messageId} and user_id = ${userId}`;
    expect(rows[0]?.reaction).toBe('laugh');
  });

  it('two different users on the same message both count', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const { id: messageId } = await createTestMessage(conversationId);
    const alice = testUserId();
    const bob = testUserId();

    await repository.set(messageId, alice, 'heart', new Date());
    await repository.set(messageId, bob, 'heart', new Date());

    const summary = await repository.summarise([messageId], alice);
    expect(summary.ok).toBe(true);
    if (!summary.ok) return;
    expect(summary.value.get(messageId)).toEqual([{ code: 'heart', count: 2, mine: true }]);
  });
});

describe('the reaction repository: remove is idempotent', () => {
  it('removes the row, and removing an absent one still answers ok', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const { id: messageId } = await createTestMessage(conversationId);
    const userId = testUserId();
    await repository.set(messageId, userId, 'heart', new Date());

    const first = await repository.remove(messageId, userId);
    const second = await repository.remove(messageId, userId);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(await countRows(messageId, userId)).toBe(0);
  });
});

describe('the reaction repository: summarise', () => {
  it('groups by code, counts per code, and marks the caller’s own', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const { id: messageId } = await createTestMessage(conversationId);
    const alice = testUserId();
    const bob = testUserId();
    const carol = testUserId();

    await repository.set(messageId, alice, 'heart', new Date());
    await repository.set(messageId, bob, 'heart', new Date());
    await repository.set(messageId, carol, 'laugh', new Date());

    const summary = await repository.summarise([messageId], carol);
    expect(summary.ok).toBe(true);
    if (!summary.ok) return;

    const forMessage = summary.value.get(messageId) ?? [];
    expect(forMessage).toHaveLength(2);
    expect(forMessage).toEqual(
      expect.arrayContaining([
        { code: 'heart', count: 2, mine: false },
        { code: 'laugh', count: 1, mine: true },
      ]),
    );
  });

  it('omits a message with no reactions from the map entirely', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const { id: messageId } = await createTestMessage(conversationId);

    const summary = await repository.summarise([messageId], testUserId());
    expect(summary.ok).toBe(true);
    if (!summary.ok) return;
    expect(summary.value.has(messageId)).toBe(false);
  });

  it('answers an empty map for an empty list of ids, without a query', async () => {
    const summary = await repository.summarise([], testUserId());
    expect(summary.ok).toBe(true);
    if (!summary.ok) return;
    expect(summary.value.size).toBe(0);
  });
});
