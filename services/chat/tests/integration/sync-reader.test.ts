import { describe, expect, it } from 'vitest';
import { createSyncReader } from '@chat/adapters/outbound/store/sync-reader.js';
import {
  addTestMember,
  createTestGroupConversation,
  createTestMessage,
  db,
  sql,
  softDeleteTestMember,
  testUserId,
} from './support.js';

const reader = createSyncReader(db);

describe('the sync reader (FR-9.3)', () => {
  it('returns messages after since across every conversation the user is in, oldest first', async () => {
    const userId = testUserId();
    const a = await createTestGroupConversation();
    const b = await createTestGroupConversation();
    await addTestMember(a.id, userId);
    await addTestMember(b.id, userId);
    const before = await createTestMessage(a.id);
    const m1 = await createTestMessage(b.id);
    const m2 = await createTestMessage(a.id);

    const result = await reader.messagesSince(userId, before.seq, 100);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((e) => e.message.id)).toEqual([m1.id, m2.id]);
  });

  it('never returns a conversation the user is not in, or was removed from', async () => {
    const userId = testUserId();
    const mine = await createTestGroupConversation();
    const notMine = await createTestGroupConversation();
    const leftIt = await createTestGroupConversation();
    await addTestMember(mine.id, userId);
    await addTestMember(leftIt.id, userId);
    await softDeleteTestMember(leftIt.id, userId);
    const start = await createTestMessage(mine.id);
    await createTestMessage(notMine.id);
    await createTestMessage(leftIt.id);
    const visible = await createTestMessage(mine.id);

    const result = await reader.messagesSince(userId, start.seq, 100);

    expect(result.ok && result.value.map((e) => e.message.id)).toEqual([visible.id]);
  });

  it('never returns a message at or below the member’s joinedAtSeq (FR-4.3)', async () => {
    const userId = testUserId();
    const convo = await createTestGroupConversation();
    const old = await createTestMessage(convo.id);
    await addTestMember(convo.id, userId, { joinedAtSeq: old.seq });
    const after = await createTestMessage(convo.id);

    const result = await reader.messagesSince(userId, 0, 100);

    const ids = result.ok ? result.value.map((e) => e.message.id) : [];
    expect(ids).toContain(after.id);
    expect(ids).not.toContain(old.id);
  });

  it('returns an older message again once it is retracted, with a cursor past every seq (FR-9.3)', async () => {
    const userId = testUserId();
    const convo = await createTestGroupConversation();
    await addTestMember(convo.id, userId);
    const old = await createTestMessage(convo.id);
    const mark = await createTestMessage(convo.id);

    await sql`update chat.messages set retracted_at = now() where id = ${old.id}`;
    const result = await reader.messagesSince(userId, mark.seq, 100);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((e) => e.message.id)).toEqual([old.id]);
    expect(result.value[0]?.message.retractedAt).not.toBeNull();
    expect(result.value[0]?.syncSeq).toBeGreaterThan(mark.seq);
  });

  it('returns an older message again when a reaction on it is set or removed', async () => {
    const userId = testUserId();
    const convo = await createTestGroupConversation();
    await addTestMember(convo.id, userId);
    const old = await createTestMessage(convo.id);
    const mark = await createTestMessage(convo.id);

    await sql`insert into chat.reactions (message_id, user_id, reaction) values (${old.id}, ${userId}, 'heart')`;
    const afterSet = await reader.messagesSince(userId, mark.seq, 100);
    expect(afterSet.ok && afterSet.value.map((e) => e.message.id)).toEqual([old.id]);
    const setSeq = afterSet.ok ? (afterSet.value[0]?.syncSeq ?? 0) : 0;

    await sql`delete from chat.reactions where message_id = ${old.id} and user_id = ${userId}`;
    const afterRemove = await reader.messagesSince(userId, setSeq, 100);
    expect(afterRemove.ok && afterRemove.value.map((e) => e.message.id)).toEqual([old.id]);
  });
});
