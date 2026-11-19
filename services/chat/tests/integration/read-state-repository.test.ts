import { describe, expect, it } from 'vitest';
import { createReadStateRepository } from '@chat/adapters/outbound/store/read-state-repository.js';
import { addTestMember, createTestGroupConversation, db, sql, testUserId } from './support.js';

const repository = createReadStateRepository(db);

async function readMarks(
  conversationId: string,
  userId: string,
): Promise<{ readonly lastReadSeq: number; readonly lastDeliveredSeq: number }> {
  const rows = await sql<{ last_read_seq: string; last_delivered_seq: string }[]>`
    select last_read_seq, last_delivered_seq
      from chat.conversation_members
     where conversation_id = ${conversationId} and user_id = ${userId}`;
  const row = rows[0];
  if (row === undefined) throw new Error(`no membership row for ${conversationId}:${userId}`);
  return { lastReadSeq: Number(row.last_read_seq), lastDeliveredSeq: Number(row.last_delivered_seq) };
}

describe('the read-state repository: markRead', () => {
  it('moves last_read_seq forward', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await addTestMember(conversationId, userId);

    const result = await repository.markRead(conversationId, userId, 5);

    expect(result.ok).toBe(true);
    expect((await readMarks(conversationId, userId)).lastReadSeq).toBe(5);
  });

  it('never moves backward — a lower seq changes nothing', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await addTestMember(conversationId, userId);
    await repository.markRead(conversationId, userId, 10);

    const result = await repository.markRead(conversationId, userId, 3);

    expect(result.ok).toBe(true);
    expect((await readMarks(conversationId, userId)).lastReadSeq).toBe(10);
  });

  it('is idempotent: the same seq twice is the same as once', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await addTestMember(conversationId, userId);

    await repository.markRead(conversationId, userId, 7);
    await repository.markRead(conversationId, userId, 7);

    expect((await readMarks(conversationId, userId)).lastReadSeq).toBe(7);
  });

  it('reports `advanced` only when the mark actually moved', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await addTestMember(conversationId, userId);

    const first = await repository.markRead(conversationId, userId, 5);
    const replay = await repository.markRead(conversationId, userId, 5);
    const lower = await repository.markRead(conversationId, userId, 2);
    const higher = await repository.markRead(conversationId, userId, 6);

    expect([first, replay, lower, higher].map((r) => r.ok && r.value.advanced)).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });

  it("does not move a different member's mark in the same conversation", async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    const otherUserId = testUserId();
    await addTestMember(conversationId, userId);
    await addTestMember(conversationId, otherUserId);

    await repository.markRead(conversationId, userId, 9);

    expect((await readMarks(conversationId, otherUserId)).lastReadSeq).toBe(0);
  });
});

describe('the read-state repository: markDelivered', () => {
  it('moves last_delivered_seq forward, independently of last_read_seq', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await addTestMember(conversationId, userId);

    await repository.markDelivered(conversationId, userId, 6);

    const marks = await readMarks(conversationId, userId);
    expect(marks.lastDeliveredSeq).toBe(6);
    expect(marks.lastReadSeq).toBe(0);
  });

  it('never moves backward — a lower seq changes nothing', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await addTestMember(conversationId, userId);
    await repository.markDelivered(conversationId, userId, 8);

    await repository.markDelivered(conversationId, userId, 2);

    expect((await readMarks(conversationId, userId)).lastDeliveredSeq).toBe(8);
  });

  it('reports `advanced` only when the mark actually moved (D-165)', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await addTestMember(conversationId, userId);

    const first = await repository.markDelivered(conversationId, userId, 5);
    const replay = await repository.markDelivered(conversationId, userId, 5);
    const lower = await repository.markDelivered(conversationId, userId, 2);
    const higher = await repository.markDelivered(conversationId, userId, 6);

    expect([first, replay, lower, higher].map((r) => r.ok && r.value.advanced)).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });

  it("does not move a different member's delivered mark in the same conversation", async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    const otherUserId = testUserId();
    await addTestMember(conversationId, userId);
    await addTestMember(conversationId, otherUserId);

    await repository.markDelivered(conversationId, userId, 9);

    expect((await readMarks(conversationId, otherUserId)).lastDeliveredSeq).toBe(0);
  });
});

describe('delivered >= read, always (D-165)', () => {
  it('a read lifts the delivered mark to at least that seq, in the same call', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await addTestMember(conversationId, userId);

    await repository.markRead(conversationId, userId, 7);

    expect(await readMarks(conversationId, userId)).toEqual({ lastReadSeq: 7, lastDeliveredSeq: 7 });
  });

  it('a read never lowers a delivered mark that is already further on', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await addTestMember(conversationId, userId);
    await repository.markDelivered(conversationId, userId, 12);

    await repository.markRead(conversationId, userId, 7);

    expect(await readMarks(conversationId, userId)).toEqual({ lastReadSeq: 7, lastDeliveredSeq: 12 });
  });
});
