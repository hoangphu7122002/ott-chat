import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createReactionRepository } from '@realtime/adapters/outbound/store/reaction-repository.js';
import { addMessage, addReaction, db, newUserId } from './support.js';

const repository = createReactionRepository(db);

describe('the reaction read: listForMessage', () => {
  it('reads back every reactor, raw — not aggregated', async () => {
    const { id: messageId } = await addMessage();
    const alice = newUserId();
    const bob = newUserId();
    await addReaction(messageId, alice, 'heart');
    await addReaction(messageId, bob, 'heart');

    const result = await repository.listForMessage(messageId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(2);
    expect(result.value.map((r) => r.userId).sort()).toEqual([alice, bob].sort());
    expect(result.value.every((r) => r.code === 'heart')).toBe(true);
  });

  it('returns an empty list for a message with no reactions', async () => {
    const { id: messageId } = await addMessage();

    const result = await repository.listForMessage(messageId);

    expect(result).toEqual({ ok: true, value: [] });
  });

  it('returns an empty list for a message id that never existed — nothing to announce', async () => {
    const result = await repository.listForMessage(uuidv7());

    expect(result).toEqual({ ok: true, value: [] });
  });
});
