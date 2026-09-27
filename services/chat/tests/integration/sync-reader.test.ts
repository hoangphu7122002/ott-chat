import { describe, expect, it } from 'vitest';
import { createSyncReader } from '@chat/adapters/outbound/store/sync-reader.js';
import {
  addTestMember,
  createTestGroupConversation,
  createTestMessage,
  db,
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
    expect(result.value.map((m) => m.id)).toEqual([m1.id, m2.id]);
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

    expect(result.ok && result.value.map((m) => m.id)).toEqual([visible.id]);
  });

  it('never returns a message at or below the member’s joinedAtSeq (FR-4.3)', async () => {
    const userId = testUserId();
    const convo = await createTestGroupConversation();
    const old = await createTestMessage(convo.id);
    await addTestMember(convo.id, userId, { joinedAtSeq: old.seq });
    const after = await createTestMessage(convo.id);

    const result = await reader.messagesSince(userId, 0, 100);

    const ids = result.ok ? result.value.map((m) => m.id) : [];
    expect(ids).toContain(after.id);
    expect(ids).not.toContain(old.id);
  });
});
