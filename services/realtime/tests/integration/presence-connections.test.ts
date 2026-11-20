import { beforeAll, describe, expect, it } from 'vitest';
import { createPresenceConnections } from '@realtime/adapters/outbound/connections/presence-connections.js';
import {
  client,
  ensureTableReady,
  putConnectionRow,
  testConnectionId,
  testUserId,
} from './connections-support.js';

const presence = createPresenceConnections(client);

beforeAll(async () => {
  await ensureTableReady();
});

const window = (): Date => new Date(Date.now() - 2 * 60 * 1000);

// FR-3.10, D-181 — what the push reads: everyone connected (cached by the caller), and one person.
describe('presence connections: listOnline (a Scan, correct as rows expire)', () => {
  it('returns every live connection with its owner — both devices of one user', async () => {
    const user = testUserId();
    const [phone, laptop] = [testConnectionId(), testConnectionId()];
    await putConnectionRow({ connectionId: phone, userId: user, lastHeartbeat: new Date() });
    await putConnectionRow({ connectionId: laptop, userId: user, lastHeartbeat: new Date() });

    const result = await presence.listOnline(window());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.value
        .filter((c) => c.userId === user)
        .map((c) => c.connectionId)
        .sort(),
    ).toEqual([laptop, phone].sort());
  });

  it('leaves out a stale heartbeat and a row past its TTL', async () => {
    const [staleUser, expiredUser] = [testUserId(), testUserId()];
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: staleUser,
      lastHeartbeat: new Date(Date.now() - 5 * 60 * 1000),
    });
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: expiredUser,
      lastHeartbeat: new Date(),
      expiresAt: new Date(Date.now() - 1000),
    });

    const result = await presence.listOnline(window());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const owners = result.value.map((c) => c.userId);
    expect(owners).not.toContain(staleUser);
    expect(owners).not.toContain(expiredUser);
  });
});

describe('presence connections: hasLiveConnection', () => {
  it('is true with a live connection and false with none', async () => {
    const [live, none] = [testUserId(), testUserId()];
    await putConnectionRow({ connectionId: testConnectionId(), userId: live, lastHeartbeat: new Date() });

    const yes = await presence.hasLiveConnection(live, window());
    const no = await presence.hasLiveConnection(none, window());

    expect(yes.ok && yes.value).toBe(true);
    expect(no.ok && no.value).toBe(false);
  });

  it('is false when the only connection is dead (old heartbeat) or expired', async () => {
    const [stale, expired] = [testUserId(), testUserId()];
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: stale,
      lastHeartbeat: new Date(Date.now() - 10 * 60 * 1000),
    });
    await putConnectionRow({
      connectionId: testConnectionId(),
      userId: expired,
      lastHeartbeat: new Date(),
      expiresAt: new Date(Date.now() - 1000),
    });

    const a = await presence.hasLiveConnection(stale, window());
    const b = await presence.hasLiveConnection(expired, window());

    expect(a.ok && a.value).toBe(false);
    expect(b.ok && b.value).toBe(false);
  });
});
