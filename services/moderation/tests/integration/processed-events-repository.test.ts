import { uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createProcessedEventsRepository } from '@moderation/adapters/outbound/store/processed-events-repository.js';
import { db, testHandlerName } from './support.js';

describe('processedEventsRepository.markProcessed', () => {
  it('resolves true the first time an (eventId, handler) pair is seen', async () => {
    const repository = createProcessedEventsRepository(db);

    const result = await repository.markProcessed(uuidv7(), testHandlerName());

    expect(result).toEqual({ ok: true, value: true });
  });

  it('resolves false on a second insert of the same pair — the redelivery case', async () => {
    const repository = createProcessedEventsRepository(db);
    const eventId = uuidv7();
    const handler = testHandlerName();

    await repository.markProcessed(eventId, handler);
    const second = await repository.markProcessed(eventId, handler);

    expect(second).toEqual({ ok: true, value: false });
  });

  it('treats the same eventId under a different handler as unseen — the shared-table case', async () => {
    const repository = createProcessedEventsRepository(db);
    const eventId = uuidv7();

    const first = await repository.markProcessed(eventId, testHandlerName());
    const second = await repository.markProcessed(eventId, testHandlerName());

    expect(first).toEqual({ ok: true, value: true });
    expect(second).toEqual({ ok: true, value: true });
  });
});
