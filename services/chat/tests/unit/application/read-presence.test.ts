import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import { readPresence } from '@chat/application/read-presence.js';
import { FakeConnectionRepository } from '@chat/tests/unit/fakes.js';
import { FakeBlockChecker, FakePresencePrivacy } from '@chat/tests/unit/people-fakes.js';

describe('readPresence', () => {
  it('is online when the last heartbeat was 30 seconds ago', async () => {
    const connections = new FakeConnectionRepository();
    const connectedAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date('2026-01-01T00:00:30Z');
    await connections.register('user-1', 'conn-1', connectedAt);

    const result = await readPresence(
      {
        connections,
        blocks: new FakeBlockChecker(),
        privacy: new FakePresencePrivacy(),
        clock: fixedClock(now),
      },
      { userId: 'user-1', callerId: 'viewer' },
    );

    expect(result).toEqual({ ok: true, value: { userId: 'user-1', online: true } });
  });

  it('is offline when the last heartbeat was 3 minutes ago', async () => {
    const connections = new FakeConnectionRepository();
    const connectedAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date('2026-01-01T00:03:00Z');
    await connections.register('user-1', 'conn-1', connectedAt);

    const result = await readPresence(
      {
        connections,
        blocks: new FakeBlockChecker(),
        privacy: new FakePresencePrivacy(),
        clock: fixedClock(now),
      },
      { userId: 'user-1', callerId: 'viewer' },
    );

    expect(result).toEqual({ ok: true, value: { userId: 'user-1', online: false } });
  });

  it('is online exactly at the 2-minute boundary', async () => {
    const connections = new FakeConnectionRepository();
    const connectedAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date('2026-01-01T00:02:00Z');
    await connections.register('user-1', 'conn-1', connectedAt);

    const result = await readPresence(
      {
        connections,
        blocks: new FakeBlockChecker(),
        privacy: new FakePresencePrivacy(),
        clock: fixedClock(now),
      },
      { userId: 'user-1', callerId: 'viewer' },
    );

    expect(result).toEqual({ ok: true, value: { userId: 'user-1', online: true } });
  });

  it('is offline for a user who has never connected', async () => {
    const connections = new FakeConnectionRepository();

    const result = await readPresence(
      {
        connections,
        blocks: new FakeBlockChecker(),
        privacy: new FakePresencePrivacy(),
        clock: fixedClock(new Date()),
      },
      { userId: 'never-connected', callerId: 'viewer' },
    );

    expect(result).toEqual({ ok: true, value: { userId: 'never-connected', online: false } });
  });

  it('takes the newest heartbeat across a user’s several connections', async () => {
    const connections = new FakeConnectionRepository();
    const now = new Date('2026-01-01T00:03:00Z');
    await connections.register('user-1', 'conn-old', new Date('2026-01-01T00:00:00Z'));
    await connections.register('user-1', 'conn-new', new Date('2026-01-01T00:02:45Z'));

    const result = await readPresence(
      {
        connections,
        blocks: new FakeBlockChecker(),
        privacy: new FakePresencePrivacy(),
        clock: fixedClock(now),
      },
      { userId: 'user-1', callerId: 'viewer' },
    );

    expect(result).toEqual({ ok: true, value: { userId: 'user-1', online: true } });
  });

  // BUG-012, D-120 — a block cuts presence, both ways.
  describe('across a block', () => {
    const now = new Date('2026-01-01T00:00:30Z');
    const online = async () => {
      const connections = new FakeConnectionRepository();
      await connections.register('b', 'conn-b', new Date('2026-01-01T00:00:00Z'));
      await connections.register('a', 'conn-a', new Date('2026-01-01T00:00:00Z'));
      return connections;
    };

    it('the blocker reads the blocked person as offline', async () => {
      const result = await readPresence(
        {
          connections: await online(),
          blocks: new FakeBlockChecker().block('a', 'b'),
          privacy: new FakePresencePrivacy(),
          clock: fixedClock(now),
        },
        { userId: 'b', callerId: 'a' },
      );
      expect(result).toEqual({ ok: true, value: { userId: 'b', online: false } });
    });

    it('the blocked person reads the blocker as offline — the same answer', async () => {
      const result = await readPresence(
        {
          connections: await online(),
          blocks: new FakeBlockChecker().block('a', 'b'),
          privacy: new FakePresencePrivacy(),
          clock: fixedClock(now),
        },
        { userId: 'a', callerId: 'b' },
      );
      expect(result).toEqual({ ok: true, value: { userId: 'a', online: false } });
    });

    it('a third person still sees them online', async () => {
      const result = await readPresence(
        {
          connections: await online(),
          blocks: new FakeBlockChecker().block('a', 'b'),
          privacy: new FakePresencePrivacy(),
          clock: fixedClock(now),
        },
        { userId: 'b', callerId: 'c' },
      );
      expect(result).toEqual({ ok: true, value: { userId: 'b', online: true } });
    });

    it('asking about yourself needs no block check', async () => {
      const result = await readPresence(
        { connections: await online(), clock: fixedClock(now) },
        { userId: 'a', callerId: 'a' },
      );
      expect(result).toEqual({ ok: true, value: { userId: 'a', online: true } });
    });

    it('fails closed when no block check is configured', async () => {
      const result = await readPresence(
        { connections: await online(), clock: fixedClock(now) },
        { userId: 'b', callerId: 'a' },
      );
      expect(result.ok).toBe(false);
    });
  });

  // FR-3.9, D-173 — "Show last seen / online" is reciprocal.
  describe('with last seen / online hidden', () => {
    const now = new Date('2026-01-01T00:00:30Z');
    const online = async () => {
      const connections = new FakeConnectionRepository();
      await connections.register('b', 'conn-b', new Date('2026-01-01T00:00:00Z'));
      await connections.register('a', 'conn-a', new Date('2026-01-01T00:00:00Z'));
      return connections;
    };
    const read = async (privacy: FakePresencePrivacy, userId: string, callerId: string) =>
      readPresence(
        { connections: await online(), blocks: new FakeBlockChecker(), privacy, clock: fixedClock(now) },
        { userId, callerId },
      );

    it('reads a person who hid theirs as offline, though the heartbeat is recorded', async () => {
      expect(await read(new FakePresencePrivacy().hide('b'), 'b', 'a')).toEqual({
        ok: true,
        value: { userId: 'b', online: false },
      });
    });

    it('shows nobody else to a viewer who hid theirs: reciprocity', async () => {
      expect(await read(new FakePresencePrivacy().hide('a'), 'b', 'a')).toEqual({
        ok: true,
        value: { userId: 'b', online: false },
      });
    });

    it('still shows a person who shares to a viewer who shares', async () => {
      expect(await read(new FakePresencePrivacy().hide('c'), 'b', 'a')).toEqual({
        ok: true,
        value: { userId: 'b', online: true },
      });
    });

    it('lets you see your own status even when hidden', async () => {
      expect(await read(new FakePresencePrivacy().hide('a'), 'a', 'a')).toEqual({
        ok: true,
        value: { userId: 'a', online: true },
      });
    });

    it('fails closed when no privacy reader is configured', async () => {
      const result = await readPresence(
        { connections: await online(), blocks: new FakeBlockChecker(), clock: fixedClock(now) },
        { userId: 'b', callerId: 'a' },
      );
      expect(result.ok).toBe(false);
    });
  });
});
