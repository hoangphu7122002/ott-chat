import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createTestGroupConversation, db, sql, testUserId } from './support.js';

const repository = createMessageRepository(db);

const countRows = async (conversationId: string, clientMsgId: string): Promise<number> => {
  const rows = await sql<{ count: string }[]>`
    select count(*)::text as count from chat.messages
     where conversation_id = ${conversationId} and client_msg_id = ${clientMsgId}`;
  return Number(rows[0]?.count ?? '0');
};

describe('the message repository: send + historyBefore', () => {
  it('sends a message and finds it in history', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const clientMsgId = uuidv7();

    const sent = await repository.send(
      conversationId,
      senderId,
      { value: 'text' },
      'hello',
      clientMsgId,
      new Date(),
    );
    const history = await repository.historyBefore(conversationId, null, 0, 10);

    expect(sent.ok).toBe(true);
    expect(history.ok).toBe(true);
    if (!sent.ok || !history.ok) return;
    expect(sent.value.conversationId).toBe(conversationId);
    expect(sent.value.senderId).toBe(senderId);
    expect(sent.value.body).toBe('hello');
    expect(sent.value.clientMsgId).toBe(clientMsgId);
    expect(typeof sent.value.seq).toBe('number');
    expect(history.value.map((m) => m.id)).toContain(sent.value.id);
  });
});

describe('the message repository: send is idempotent (FR-3.8)', () => {
  it('a resend with the same (conversationId, clientMsgId) returns the same seq and creates one row', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const clientMsgId = uuidv7();

    const first = await repository.send(
      conversationId,
      senderId,
      { value: 'text' },
      'hello',
      clientMsgId,
      new Date(),
    );
    const second = await repository.send(
      conversationId,
      senderId,
      { value: 'text' },
      'hello (retry)',
      clientMsgId,
      new Date(),
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.id).toBe(first.value.id);
    expect(second.value.seq).toBe(first.value.seq);
    expect(second.value.body).toBe(first.value.body);
    expect(await countRows(conversationId, clientMsgId)).toBe(1);
  });

  it('a resend with a different clientMsgId is a distinct message', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();

    const first = await repository.send(
      conversationId,
      senderId,
      { value: 'text' },
      'a',
      uuidv7(),
      new Date(),
    );
    const second = await repository.send(
      conversationId,
      senderId,
      { value: 'text' },
      'b',
      uuidv7(),
      new Date(),
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.seq).not.toBe(first.value.seq);
  });
});

describe('the message repository: historyBefore', () => {
  const send = (conversationId: string, body: string) =>
    repository.send(conversationId, testUserId(), { value: 'text' }, body, uuidv7(), new Date());

  it('never returns a message with seq at or below joinedAtSeq', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const before = await send(conversationId, 'before-join');
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const after = await send(conversationId, 'after-join');
    expect(after.ok).toBe(true);
    if (!after.ok) return;

    const result = await repository.historyBefore(conversationId, null, before.value.seq, 10);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ids = result.value.map((m) => m.id);
    expect(ids).toContain(after.value.id);
    expect(ids).not.toContain(before.value.id);
  });

  it('reads backwards from the cursor, newest first, never using OFFSET semantics that would skip a delete', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sent = [];
    for (const body of ['one', 'two', 'three', 'four']) {
      const result = await send(conversationId, body);
      expect(result.ok).toBe(true);
      if (result.ok) sent.push(result.value);
    }

    const firstPage = await repository.historyBefore(conversationId, null, 0, 2);
    expect(firstPage.ok).toBe(true);
    if (!firstPage.ok) return;
    expect(firstPage.value.map((m) => m.body)).toEqual(['four', 'three']);

    const cursor = firstPage.value[firstPage.value.length - 1]!.seq;
    const secondPage = await repository.historyBefore(conversationId, cursor, 0, 2);
    expect(secondPage.ok).toBe(true);
    if (!secondPage.ok) return;
    expect(secondPage.value.map((m) => m.body)).toEqual(['two', 'one']);
  });

  it('excludes a soft-deleted message', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const result = await send(conversationId, 'retracted');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    await sql`update chat.messages set deleted_at = now() where id = ${result.value.id}`;

    const history = await repository.historyBefore(conversationId, null, 0, 10);

    expect(history.ok).toBe(true);
    if (!history.ok) return;
    expect(history.value.map((m) => m.id)).not.toContain(result.value.id);
  });
});
