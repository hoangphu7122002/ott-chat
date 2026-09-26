import { beforeAll, describe, expect, it } from 'vitest';
import { createConnectionRepository } from '@realtime/adapters/outbound/connections/connection-repository.js';
import {
  client,
  ensureTableReady,
  registerConnection,
  testConnectionId,
  testUserId,
} from './connections-support.js';

const repository = createConnectionRepository(client);

beforeAll(async () => {
  await ensureTableReady();
});

describe('the connections read: listForUsers', () => {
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
    await registerConnection(userId, phone, new Date());
    await registerConnection(userId, laptop, new Date());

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
    await registerConnection(userId, staleConnectionId, new Date('2000-01-01T00:00:00.000Z'));
    await registerConnection(userId, freshConnectionId, new Date());

    const result = await repository.listForUsers([userId]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((c) => c.connectionId)).toEqual([freshConnectionId]);
  });
});

describe('the connections read: forget', () => {
  it('is idempotent: forgetting a connection that is already gone still succeeds', async () => {
    const connectionId = testConnectionId();
    await registerConnection(testUserId(), connectionId, new Date());

    const first = await repository.forget(connectionId);
    const second = await repository.forget(connectionId);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
  });

  it('succeeds for a connection that never existed', async () => {
    const result = await repository.forget(testConnectionId());

    expect(result.ok).toBe(true);
  });

  it('removes the connection so a later listForUsers no longer returns it', async () => {
    const userId = testUserId();
    const connectionId = testConnectionId();
    await registerConnection(userId, connectionId, new Date());

    await repository.forget(connectionId);
    const result = await repository.listForUsers([userId]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((c) => c.connectionId)).not.toContain(connectionId);
  });
});
