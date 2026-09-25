import { beforeAll, describe, expect, it } from 'vitest';
import { createConnectionRepository } from '@chat/adapters/outbound/connections/connection-repository.js';
import { client, ensureTableReady, testConnectionId, testUserId } from './connections-support.js';

const repository = createConnectionRepository(client);

beforeAll(async () => {
  await ensureTableReady();
});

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

describe('the connections repository: listForUsers', () => {
  it('returns empty without a round trip, for an empty list', async () => {
    // A client that touches the store at all fails the test — proving the
    // repository returns before it ever reaches DynamoDB.
    const poisoned = {
      send: () => {
        throw new Error('must not touch the store for an empty list');
      },
    } as unknown as Parameters<typeof createConnectionRepository>[0];
    const repositoryWithPoisonedClient = createConnectionRepository(poisoned);

    const result = await repositoryWithPoisonedClient.listForUsers([]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual([]);
  });

  it('returns every connection a user holds, across devices (FR-9.1)', async () => {
    const userId = testUserId();
    const phone = testConnectionId();
    const laptop = testConnectionId();
    expect((await repository.register(userId, phone, new Date())).ok).toBe(true);
    expect((await repository.register(userId, laptop, new Date())).ok).toBe(true);

    const result = await repository.listForUsers([userId]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((c) => c.connectionId).sort()).toEqual([laptop, phone].sort());
    for (const connection of result.value) {
      expect(connection.userId).toBe(userId);
    }
  });

  it('does not return a row past its TTL', async () => {
    const userId = testUserId();
    const staleConnectionId = testConnectionId();
    const freshConnectionId = testConnectionId();
    // Registered so long ago that whatever TTL window the adapter uses has
    // already elapsed — the port's docstring never names a duration, so the
    // test does not assume one.
    expect(
      (await repository.register(userId, staleConnectionId, new Date('2000-01-01T00:00:00.000Z'))).ok,
    ).toBe(true);
    expect((await repository.register(userId, freshConnectionId, new Date())).ok).toBe(true);

    const result = await repository.listForUsers([userId]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((c) => c.connectionId)).toEqual([freshConnectionId]);
  });
});
