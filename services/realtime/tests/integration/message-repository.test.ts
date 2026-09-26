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

  it('carries media for an image message — the socket push, not just the history read', async () => {
    const { id } = await addMessage({
      kind: 'image',
      body: '',
      mediaKey: 'uploads/user-1/abc.jpg',
      mediaMeta: { contentType: 'image/jpeg', sizeBytes: 12345 },
    });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value?.media).toEqual({
      key: 'uploads/user-1/abc.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 12345,
    });
  });

  it('omits media for a retracted message — still found, but the attachment does not leak', async () => {
    const { id } = await addMessage({
      kind: 'image',
      body: '',
      mediaKey: 'uploads/user-1/retracted.jpg',
      mediaMeta: { contentType: 'image/jpeg', sizeBytes: 999 },
      retracted: true,
    });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).not.toBeNull();
    expect(result.value?.media).toBeUndefined();
  });

  it('empties body and carries retractedAt/retractedReason for a retracted text message — the socket push must not leak withdrawn text either', async () => {
    const { id } = await addMessage({
      body: 'text the sender asked to withdraw',
      retracted: true,
      retractedReason: 'moderation',
    });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value?.body).toBe('');
    expect(typeof result.value?.retractedAt).toBe('string');
    expect(result.value?.retractedReason).toBe('moderation');
  });

  it('carries retractedAt with no retractedReason for a self-retraction — reason is absent, not empty-string', async () => {
    const { id } = await addMessage({ body: 'oops', retracted: true });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(typeof result.value?.retractedAt).toBe('string');
    expect(result.value?.retractedReason).toBeUndefined();
  });
});
