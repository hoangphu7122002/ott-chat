import { beforeAll, describe, expect, it } from 'vitest';
import { createConnectionRepository } from '@chat/adapters/outbound/connections/connection-repository.js';
import { client, ensureTableReady, testConnectionId, testUserId } from './connections-support.js';

const repository = createConnectionRepository(client);

beforeAll(async () => {
  await ensureTableReady();
});

// Trimmed to register/forget (release #5, T7): `listForUsers` and the
// connections it reads back moved to `services/realtime`'s own copy of this
// adapter — see `services/realtime/tests/integration/connection-repository.test.ts`.

describe('the connections repository: register', () => {
  it('records a connection so it is findable by its user afterwards', async () => {
    const userId = testUserId();
    const connectionId = testConnectionId();

    const registered = await repository.register(userId, connectionId, new Date());

    expect(registered.ok).toBe(true);
  });
});

describe('the connections repository: forget', () => {
  it('is idempotent: forgetting a connection that is already gone still succeeds', async () => {
    const userId = testUserId();
    const connectionId = testConnectionId();
    const registered = await repository.register(userId, connectionId, new Date());
    expect(registered.ok).toBe(true);

    const first = await repository.forget(connectionId);
    const second = await repository.forget(connectionId);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
  });

  it('succeeds for a connection that never existed', async () => {
    const result = await repository.forget(testConnectionId());

    expect(result.ok).toBe(true);
  });
});
