import { uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { webPushDeviceKey } from '@notification/domain/device.js';
import { createDeviceRepository } from '@notification/adapters/outbound/store/device-repository.js';
import { db, sql } from './support.js';

const devices = createDeviceRepository(db);
const NOW = new Date('2026-11-21T10:00:00.000Z');
const token = (): string => `tok-${uuidv7()}`;

const must = <T>(result: { ok: true; value: T } | { ok: false }): T => {
  if (!result.ok) throw new Error('repository call failed');
  return result.value;
};

const register = (userId: string, tok: string, now = NOW, appVersion: string | null = null) =>
  devices.register(
    { userId, token: tok, provider: 'fcm', platform: 'android', appVersion, webPush: null, now },
    10,
  );

const row = async (tok: string) => {
  const [r] = await sql<
    { user_id: string; app_version: string | null; last_seen_at: Date; deleted_at: Date | null }[]
  >`
    select user_id, app_version, last_seen_at, deleted_at from notification.devices where token = ${tok}`;
  return r;
};

describe('DeviceRepository over notification.devices (FR-8.5, D-189)', () => {
  it('register is an idempotent upsert by token: one row, last_seen_at and version move', async () => {
    const user = uuidv7();
    const tok = token();
    must(await register(user, tok, NOW, '1'));

    must(await register(user, tok, new Date(NOW.getTime() + 60_000), '2'));

    const rows = await sql`select 1 from notification.devices where token = ${tok}`;
    expect(rows).toHaveLength(1);
    const r = await row(tok);
    expect(r?.app_version).toBe('2');
    expect(new Date(r?.last_seen_at ?? 0).getTime()).toBe(NOW.getTime() + 60_000);
  });

  it('a token registered by someone else moves to them, and a retired token comes back to life', async () => {
    const [a, b] = [uuidv7(), uuidv7()];
    const tok = token();
    must(await register(a, tok));
    must(await devices.unregister(a, tok, NOW));
    expect((await row(tok))?.deleted_at).not.toBeNull();

    must(await register(b, tok));

    const r = await row(tok);
    expect(r?.user_id).toBe(b);
    expect(r?.deleted_at).toBeNull();
  });

  it('keeps a user to the cap by retiring the oldest last_seen_at first', async () => {
    const user = uuidv7();
    const tokens: string[] = [];
    for (let i = 0; i < 12; i++) {
      const tok = token();
      tokens.push(tok);
      must(await register(user, tok, new Date(NOW.getTime() + i * 1000)));
    }

    const live = must(await devices.activeForUsers([user])).map((d) => d.token);

    expect(live.sort()).toEqual(tokens.slice(2).sort());
    expect((await row(tokens[0] ?? ''))?.deleted_at).not.toBeNull();
  });

  it('the cap is per user: another user’s devices are untouched', async () => {
    const [a, b] = [uuidv7(), uuidv7()];
    const bToken = token();
    must(await register(b, bToken));
    for (let i = 0; i < 12; i++) must(await register(a, token(), new Date(NOW.getTime() + i * 1000)));

    expect(must(await devices.activeForUsers([b])).map((d) => d.token)).toEqual([bToken]);
  });

  it('unregister retires only the caller’s device, and is a quiet no-op otherwise', async () => {
    const [a, b] = [uuidv7(), uuidv7()];
    const tok = token();
    must(await register(a, tok));

    must(await devices.unregister(b, tok, NOW)); // not theirs
    expect((await row(tok))?.deleted_at).toBeNull();
    must(await devices.unregister(a, tok, NOW));
    expect((await row(tok))?.deleted_at).not.toBeNull();
    must(await devices.unregister(a, tok, new Date(NOW.getTime() + 5000))); // again
    must(await devices.unregister(a, token(), NOW)); // never registered
  });

  it('activeForUsers lists live devices only, for the users asked about', async () => {
    const [a, b, c] = [uuidv7(), uuidv7(), uuidv7()];
    const [t1, t2, t3] = [token(), token(), token()];
    must(await register(a, t1));
    must(await register(a, t2));
    must(await register(b, t3));
    must(await devices.unregister(a, t2, NOW));

    const found = must(await devices.activeForUsers([a, b, c]));

    expect(found.map((d) => d.token).sort()).toEqual([t1, t3].sort());
    expect(must(await devices.activeForUsers([]))).toEqual([]);
  });

  it('retire kills the tokens FCM named, whoever owns them, and ignores unknown ones', async () => {
    const [a, b] = [uuidv7(), uuidv7()];
    const [t1, t2] = [token(), token()];
    must(await register(a, t1));
    must(await register(b, t2));

    must(await devices.retire([t1, t2, token()], NOW));

    expect(must(await devices.activeForUsers([a, b]))).toEqual([]);
    must(await devices.retire([], NOW));
  });

  describe('Web Push rows (FR-8.6, D-191)', () => {
    const subscribe = (userId: string, endpoint: string, now = NOW) =>
      devices.register(
        {
          userId,
          token: webPushDeviceKey(endpoint),
          provider: 'webpush',
          platform: 'web',
          appVersion: null,
          webPush: { endpoint, p256dh: 'p256dh-key', auth: 'auth-secret', userAgent: 'Safari' },
          now,
        },
        10,
      );
    const endpointOf = (): string => `https://web.push.apple.com/${uuidv7()}`;

    it('stores endpoint and keys, and activeForUsers hands them back next to the FCM devices', async () => {
      const user = uuidv7();
      const endpoint = endpointOf();
      const fcm = token();
      must(await register(user, fcm));
      must(await subscribe(user, endpoint));

      const found = must(await devices.activeForUsers([user]));

      expect(found.find((d) => d.token === fcm)).toMatchObject({ provider: 'fcm', webPush: null });
      expect(found.find((d) => d.token === webPushDeviceKey(endpoint))).toEqual({
        userId: user,
        token: webPushDeviceKey(endpoint),
        provider: 'webpush',
        webPush: { endpoint, p256dh: 'p256dh-key', auth: 'auth-secret' },
      });
    });

    it('is one row per endpoint: subscribing again moves it to the caller and revives it', async () => {
      const [a, b] = [uuidv7(), uuidv7()];
      const endpoint = endpointOf();
      must(await subscribe(a, endpoint));
      must(await devices.unregister(a, webPushDeviceKey(endpoint), NOW));

      must(await subscribe(b, endpoint, new Date(NOW.getTime() + 1000)));
      must(await subscribe(b, endpoint, new Date(NOW.getTime() + 2000)));

      const rows =
        await sql`select user_id, deleted_at, provider from notification.devices where endpoint = ${endpoint}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ user_id: b, deleted_at: null, provider: 'webpush' });
    });

    it('the unique index on endpoint refuses a second row for it, and tolerates every FCM row having none', async () => {
      const endpoint = endpointOf();
      must(await subscribe(uuidv7(), endpoint));
      await expect(
        sql`insert into notification.devices (id, user_id, token, platform, provider, endpoint)
            values (${uuidv7()}, ${uuidv7()}, ${`other-${uuidv7()}`}, 'web', 'webpush', ${endpoint})`,
      ).rejects.toThrow();
      must(await register(uuidv7(), token()));
      must(await register(uuidv7(), token())); // two NULL endpoints: fine
    });

    it('the cap of ten counts both providers together, oldest first', async () => {
      const user = uuidv7();
      const handles: string[] = [];
      for (let i = 0; i < 12; i++) {
        const at = new Date(NOW.getTime() + i * 1000);
        if (i % 2 === 0) {
          const endpoint = endpointOf();
          handles.push(webPushDeviceKey(endpoint));
          must(await subscribe(user, endpoint, at));
        } else {
          const tok = token();
          handles.push(tok);
          must(await register(user, tok, at));
        }
      }

      const live = must(await devices.activeForUsers([user])).map((d) => d.token);

      expect(live.sort()).toEqual(handles.slice(2).sort());
    });

    it('unregister by endpoint hash retires the caller’s subscription only; retire kills a dead one', async () => {
      const [a, b] = [uuidv7(), uuidv7()];
      const endpoint = endpointOf();
      must(await subscribe(a, endpoint));

      must(await devices.unregister(b, webPushDeviceKey(endpoint), NOW));
      expect(must(await devices.activeForUsers([a]))).toHaveLength(1);

      must(await devices.retire([webPushDeviceKey(endpoint)], NOW));
      expect(must(await devices.activeForUsers([a]))).toEqual([]);
    });
  });
});
