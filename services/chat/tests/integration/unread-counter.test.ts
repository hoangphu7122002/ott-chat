import { describe, expect, it } from 'vitest';
import { createUnreadCounter } from '@chat/adapters/outbound/store/unread-counter.js';
import {
  addTestMember,
  createTestGroupConversation,
  createTestMessage,
  db,
  sql,
  testUserId,
} from './support.js';

const counter = createUnreadCounter(db);

describe('the unread counter (FR-8.1)', () => {
  it('counts others’ messages above the read mark, immediately, and not my own', async () => {
    const me = testUserId();
    const other = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, me);
    await addTestMember(id, other);
    await createTestMessage(id, { senderId: other });
    await createTestMessage(id, { senderId: other });
    await createTestMessage(id, { senderId: me });
    const third = await createTestMessage(id, { senderId: other });

    const before = await counter.unreadCounts(me);
    expect(before.ok && before.value.get(id)).toBe(3);

    await sql`update chat.conversation_members set last_read_seq = ${third.seq}
               where conversation_id = ${id} and user_id = ${me}`;
    const after = await counter.unreadCounts(me);
    expect(after.ok && (after.value.get(id) ?? 0)).toBe(0);
  });

  it('ignores retracted messages and what came before the member joined', async () => {
    const me = testUserId();
    const other = testUserId();
    const { id } = await createTestGroupConversation();
    const old = await createTestMessage(id, { senderId: other });
    await addTestMember(id, me, { joinedAtSeq: old.seq });
    const retracted = await createTestMessage(id, { senderId: other });
    await sql`update chat.messages set retracted_at = now() where id = ${retracted.id}`;
    await createTestMessage(id, { senderId: other });

    const result = await counter.unreadCounts(me);
    expect(result.ok && result.value.get(id)).toBe(1);
  });
});
