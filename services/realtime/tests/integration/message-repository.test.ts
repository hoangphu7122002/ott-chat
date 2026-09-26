import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createMessageRepository } from '@realtime/adapters/outbound/store/message-repository.js';
import { addMessage, db } from './support.js';

const repository = createMessageRepository(db);

describe('the message read: findById', () => {
  it('reads back the full row — never the truncated preview an event would carry', async () => {
    const { id, conversationId } = await addMessage({ body: 'the full body, longer than any preview' });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).not.toBeNull();
    expect(result.value?.conversationId).toBe(conversationId);
    expect(result.value?.body).toBe('the full body, longer than any preview');
    expect(result.value?.kind).toBe('text');
    expect(typeof result.value?.seq).toBe('number');
    expect(typeof result.value?.createdAt).toBe('string');
  });

  it('returns null for a message that was retracted/deleted — nothing left to announce', async () => {
    const { id } = await addMessage({ deleted: true });

    const result = await repository.findById(id);

    expect(result).toEqual({ ok: true, value: null });
  });

  it('returns null for a message id that never existed', async () => {
    const result = await repository.findById(uuidv7());

    expect(result).toEqual({ ok: true, value: null });
  });
});
