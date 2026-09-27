import { beforeAll, describe, expect, it } from 'vitest';
import { createConnectionRepository } from '@chat/adapters/outbound/connections/connection-repository.js';
import { client, ensureTableReady, testConnectionId, testUserId } from './connections-support.js';

const repository = createConnectionRepository(client);

beforeAll(async () => {
  await ensureTableReady();
});

// `listForUsers` moved to `services/realtime`'s own copy of this adapter
// (release #5, T7) — see
// `services/realtime/tests/integration/connection-repository.test.ts`. This
// one stays chat-ws's own — connection lifecycle, and (release #7, T5)
// presence, both read the connection this side registers.

describe('the connections repository: register', () => {
  it('records a connection so it is findable by its user afterwards', async () => {
    const userId = testUserId();
    const connectionId = testConnectionId();

    const registered = await repository.register(userId, connectionId, new Date());

    expect(registered.ok).toBe(true);
  });

  it('counts connecting itself as a heartbeat — online from the first moment, not after 60s', async () => {
    const userId = testUserId();
    const connectionId = testConnectionId();
    const now = new Date();

    const registered = await repository.register(userId, connectionId, now);
    expect(registered.ok).toBe(true);

    const last = await repository.lastHeartbeatFor(userId);
    expect(last.ok).toBe(true);
    expect(last.ok && last.value?.toISOString()).toBe(now.toISOString());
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

describe('the connections repository: recordHeartbeat', () => {
  it("moves the connection's lastHeartbeat forward", async () => {
    const userId = testUserId();
    const connectionId = testConnectionId();
    // Real, near-now timestamps throughout this describe block: the TTL this
    // adapter writes at `register` is computed from `now`, and
    // `lastHeartbeatFor`'s own filter compares it against the *real* clock —
    // a simulated past date would make the row look already TTL-expired.
    const connectedAt = new Date();
    await repository.register(userId, connectionId, connectedAt);

    const heartbeatAt = new Date(connectedAt.getTime() + 60_000);
    const recorded = await repository.recordHeartbeat(connectionId, heartbeatAt);
    expect(recorded.ok).toBe(true);

    const last = await repository.lastHeartbeatFor(userId);
    expect(last.ok && last.value?.toISOString()).toBe(heartbeatAt.toISOString());
  });

  it('is idempotent: a connection that already closed still answers ok', async () => {
    const result = await repository.recordHeartbeat(testConnectionId(), new Date());

    expect(result.ok).toBe(true);
  });
});

describe('the connections repository: lastHeartbeatFor', () => {
  it('answers null for a user with no open connection', async () => {
    const result = await repository.lastHeartbeatFor(testUserId());

    expect(result).toEqual({ ok: true, value: null });
  });

  it('takes the newest heartbeat across more than one open connection', async () => {
    const userId = testUserId();
    const older = testConnectionId();
    const newer = testConnectionId();
    const connectedAt = new Date();
    await repository.register(userId, older, connectedAt);
    await repository.register(userId, newer, connectedAt);

    const newerHeartbeat = new Date(connectedAt.getTime() + 120_000);
    await repository.recordHeartbeat(older, new Date(connectedAt.getTime() + 30_000));
    await repository.recordHeartbeat(newer, newerHeartbeat);

    const last = await repository.lastHeartbeatFor(userId);
    expect(last.ok && last.value?.toISOString()).toBe(newerHeartbeat.toISOString());
  });
});
