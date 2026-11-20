import { uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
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
  devices.register({ userId, token: tok, platform: 'android', appVersion, now }, 10);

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
});
