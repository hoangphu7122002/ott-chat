import { describe, expect, it } from 'vitest';
import { createProcessedEventsRepository } from '@analytics/adapters/outbound/store/processed-events-repository.js';
import { db, randomId } from './support.js';

const repository = createProcessedEventsRepository(db);

describe('the processed-events repository: claim', () => {
  it('claims a fresh (eventId, handler) pair', async () => {
    const result = await repository.claim(randomId(), 'analytics');
    expect(result).toEqual({ ok: true, value: true });
  });

  it('FR-6.7 — a replayed (eventId, handler) pair is not claimed twice', async () => {
    const eventId = randomId();

    const first = await repository.claim(eventId, 'analytics');
    const replay = await repository.claim(eventId, 'analytics');

    expect(first).toEqual({ ok: true, value: true });
    expect(replay).toEqual({ ok: true, value: false });
  });

  it('D-56 — the same eventId claims independently per handler', async () => {
    const eventId = randomId();

    const analytics = await repository.claim(eventId, 'analytics');
    const notification = await repository.claim(eventId, 'notification');

    expect(analytics).toEqual({ ok: true, value: true });
    expect(notification).toEqual({ ok: true, value: true });
  });
});
