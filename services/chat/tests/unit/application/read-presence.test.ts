import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import { readPresence } from '@chat/application/read-presence.js';
import { FakeConnectionRepository } from '@chat/tests/unit/fakes.js';

describe('readPresence', () => {
  it('is online when the last heartbeat was 30 seconds ago', async () => {
    const connections = new FakeConnectionRepository();
    const connectedAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date('2026-01-01T00:00:30Z');
    await connections.register('user-1', 'conn-1', connectedAt);

    const result = await readPresence({ connections, clock: fixedClock(now) }, { userId: 'user-1' });

    expect(result).toEqual({ ok: true, value: { userId: 'user-1', online: true } });
  });

  it('is offline when the last heartbeat was 3 minutes ago', async () => {
    const connections = new FakeConnectionRepository();
    const connectedAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date('2026-01-01T00:03:00Z');
    await connections.register('user-1', 'conn-1', connectedAt);

    const result = await readPresence({ connections, clock: fixedClock(now) }, { userId: 'user-1' });

    expect(result).toEqual({ ok: true, value: { userId: 'user-1', online: false } });
  });

  it('is online exactly at the 2-minute boundary', async () => {
    const connections = new FakeConnectionRepository();
    const connectedAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date('2026-01-01T00:02:00Z');
    await connections.register('user-1', 'conn-1', connectedAt);

    const result = await readPresence({ connections, clock: fixedClock(now) }, { userId: 'user-1' });

    expect(result).toEqual({ ok: true, value: { userId: 'user-1', online: true } });
  });

  it('is offline for a user who has never connected', async () => {
    const connections = new FakeConnectionRepository();

    const result = await readPresence(
      { connections, clock: fixedClock(new Date()) },
      { userId: 'never-connected' },
    );

    expect(result).toEqual({ ok: true, value: { userId: 'never-connected', online: false } });
  });

  it('takes the newest heartbeat across a user’s several connections', async () => {
    const connections = new FakeConnectionRepository();
    const now = new Date('2026-01-01T00:03:00Z');
    await connections.register('user-1', 'conn-old', new Date('2026-01-01T00:00:00Z'));
    await connections.register('user-1', 'conn-new', new Date('2026-01-01T00:02:45Z'));

    const result = await readPresence({ connections, clock: fixedClock(now) }, { userId: 'user-1' });

    expect(result).toEqual({ ok: true, value: { userId: 'user-1', online: true } });
  });
});
