import { beforeAll, describe, expect, it } from 'vitest';
import { createCallAnswerClaims } from '@chat/adapters/outbound/connections/call-answer-claims.js';
import { createConnectionRepository } from '@chat/adapters/outbound/connections/connection-repository.js';
import {
  client,
  ensureTableReady,
  putConnectionRow,
  testConnectionId,
  testUserId,
} from './connections-support.js';

const repository = createConnectionRepository(client);
const claims = createCallAnswerClaims(client);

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

// FR-3.10, D-181 — "who is connected", read for everyone at once.
describe('the connections repository: listOnlineUserIds (a Scan, correct as rows expire)', () => {
  const window = (): Date => new Date(Date.now() - 2 * 60 * 1000);

  it('lists each user with a live connection once, across devices', async () => {
    const [phoneUser, tabbed] = [testUserId(), testUserId()];
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: phoneUser,
      lastHeartbeat: new Date(),
    });
    await putConnectionRow({ connectionId: testConnectionId(), userId: tabbed, lastHeartbeat: new Date() });
    await putConnectionRow({ connectionId: testConnectionId(), userId: tabbed, lastHeartbeat: new Date() });

    const result = await repository.listOnlineUserIds(window());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.filter((id) => id === tabbed)).toHaveLength(1);
    expect(result.value).toContain(phoneUser);
  });

  it('leaves out a connection whose heartbeat is older than the window (a killed app, $disconnect not fired yet)', async () => {
    const [stale, fresh] = [testUserId(), testUserId()];
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: stale,
      lastHeartbeat: new Date(Date.now() - 5 * 60 * 1000),
    });
    await putConnectionRow({ connectionId: testConnectionId(), userId: fresh, lastHeartbeat: new Date() });

    const result = await repository.listOnlineUserIds(window());

    expect(result.ok && result.value).toContain(fresh);
    expect(result.ok && result.value).not.toContain(stale);
  });

  it('leaves out a row past its TTL even with a fresh heartbeat — the sweep lags, the read must not', async () => {
    const expired = testUserId();
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: expired,
      lastHeartbeat: new Date(),
      expiresAt: new Date(Date.now() - 60 * 1000),
    });

    const result = await repository.listOnlineUserIds(window());

    expect(result.ok && result.value).not.toContain(expired);
  });

  it('a user stays listed while one of two devices is live and the other is dead', async () => {
    const user = testUserId();
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: user,
      lastHeartbeat: new Date(Date.now() - 10 * 60 * 1000),
    });
    await putConnectionRow({ connectionId: testConnectionId(), userId: user, lastHeartbeat: new Date() });

    const result = await repository.listOnlineUserIds(window());

    expect(result.ok && result.value).toContain(user);
  });
});

describe('the connections repository: listLiveConnectionIds (first / last connection)', () => {
  const window = (): Date => new Date(Date.now() - 2 * 60 * 1000);

  it('returns only this user’s connections with a heartbeat inside the window and a live TTL', async () => {
    const user = testUserId();
    const live = testConnectionId();
    await putConnectionRow({ connectionId: live, userId: user, lastHeartbeat: new Date() });
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: user,
      lastHeartbeat: new Date(Date.now() - 10 * 60 * 1000),
    });
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: user,
      lastHeartbeat: new Date(),
      expiresAt: new Date(Date.now() - 1000),
    });
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: testUserId(),
      lastHeartbeat: new Date(),
    });

    const result = await repository.listLiveConnectionIds(user, window());

    expect(result.ok && result.value).toEqual([live]);
  });

  it('is empty for a user with no connection', async () => {
    const result = await repository.listLiveConnectionIds(testUserId(), window());

    expect(result.ok && result.value).toEqual([]);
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

describe('the call answer claims (BUG-008)', () => {
  const callId = () => `call-${testConnectionId()}`;

  it('the first connection to claim a call wins and every later one loses', async () => {
    const id = callId();
    const first = testConnectionId();
    const second = testConnectionId();

    expect(await claims.claim('conv-1', id, first)).toEqual({ ok: true, value: 'won' });
    expect(await claims.claim('conv-1', id, second)).toEqual({ ok: true, value: 'lost' });
  });

  it('is idempotent for the winner: a retransmitted frame is still the winner', async () => {
    const id = callId();
    const winner = testConnectionId();

    await claims.claim('conv-1', id, winner);

    expect(await claims.claim('conv-1', id, winner)).toEqual({ ok: true, value: 'won' });
  });

  it('is scoped to the conversation: the same call id elsewhere is a different call', async () => {
    const id = callId();

    await claims.claim('conv-1', id, testConnectionId());

    expect(await claims.claim('conv-2', id, testConnectionId())).toEqual({ ok: true, value: 'won' });
  });

  it('leaves no trace in the by-user index: a claim is never a connection to post to', async () => {
    const userId = testUserId();
    await claims.claim('conv-1', callId(), testConnectionId());

    const connections = await repository.listConnectionIdsFor([userId]);

    expect(connections).toEqual({ ok: true, value: [] });
  });
});
