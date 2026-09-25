import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createEventStore } from '@notification/adapters/outbound/store/event-store.js';
import { db } from './support.js';

const repository = createEventStore(db);

describe('the event store: claim', () => {
  it('claims an (eventId, handler) pair the first time', async () => {
    const eventId = uuidv7();

    const result = await repository.claim(eventId, 'notification');

    expect(result).toEqual({ ok: true, value: 'claimed' });
  });

  it('reports duplicate for the same (eventId, handler) pair claimed again', async () => {
    const eventId = uuidv7();
    await repository.claim(eventId, 'notification');

    const result = await repository.claim(eventId, 'notification');

    expect(result).toEqual({ ok: true, value: 'duplicate' });
  });

  it('claims the same eventId again for a different handler — D-56, the key is (eventId, handler)', async () => {
    const eventId = uuidv7();
    await repository.claim(eventId, 'notification');

    const result = await repository.claim(eventId, 'moderation');

    expect(result).toEqual({ ok: true, value: 'claimed' });
  });
});
