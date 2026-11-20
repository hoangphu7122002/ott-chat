import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import { MAX_DEVICES_PER_USER, webPushDeviceKey } from '@notification/domain/device.js';
import { registerDevice } from '@notification/application/register-device.js';
import { unregisterDevice } from '@notification/application/unregister-device.js';
import { FakeDeviceRepository } from '@notification/tests/unit/push-fakes.js';

const clock = fixedClock(new Date('2026-11-21T10:00:00.000Z'));
const token = (n: number): string => `tok-${String(n).padStart(4, '0')}-abcdefghijklmnopqrstuvwxyz`;

const setup = () => ({ devices: new FakeDeviceRepository(), clock });

describe('registerDevice (FR-8.5)', () => {
  it('registers a device for the caller', async () => {
    const ports = setup();

    const result = await registerDevice(ports, { userId: 'u1', token: token(1), platform: 'android' });

    expect(result.ok).toBe(true);
    expect(ports.devices.live('u1')).toEqual([token(1)]);
  });

  it('is idempotent: the same token twice is one device', async () => {
    const ports = setup();
    await registerDevice(ports, { userId: 'u1', token: token(1), platform: 'android' });

    const again = await registerDevice(ports, {
      userId: 'u1',
      token: token(1),
      platform: 'android',
      appVersion: '2',
    });

    expect(again.ok).toBe(true);
    expect(ports.devices.rows).toHaveLength(1);
    expect(ports.devices.rows[0]?.appVersion).toBe('2');
  });

  it('moves a token to whoever registers it now (the phone changed hands)', async () => {
    const ports = setup();
    await registerDevice(ports, { userId: 'u1', token: token(1), platform: 'android' });

    await registerDevice(ports, { userId: 'u2', token: token(1), platform: 'android' });

    expect(ports.devices.live('u1')).toEqual([]);
    expect(ports.devices.live('u2')).toEqual([token(1)]);
  });

  it('revives a retired token', async () => {
    const ports = setup();
    await registerDevice(ports, { userId: 'u1', token: token(1), platform: 'android' });
    await unregisterDevice(ports, { userId: 'u1', token: token(1) });
    expect(ports.devices.live('u1')).toEqual([]);

    await registerDevice(ports, { userId: 'u1', token: token(1), platform: 'android' });

    expect(ports.devices.live('u1')).toEqual([token(1)]);
  });

  it(`keeps at most ${MAX_DEVICES_PER_USER} live devices per user, retiring the oldest first`, async () => {
    const ports = setup();
    for (let i = 0; i <= MAX_DEVICES_PER_USER; i++) {
      const at = new Date(Date.UTC(2026, 10, 21, 10, i));
      await registerDevice(
        { devices: ports.devices, clock: fixedClock(at) },
        {
          userId: 'u1',
          token: token(i),
          platform: 'android',
        },
      );
    }

    const live = ports.devices.live('u1');
    expect(live).toHaveLength(MAX_DEVICES_PER_USER);
    expect(live).not.toContain(token(0));
    expect(live).toContain(token(MAX_DEVICES_PER_USER));
  });

  it('refuses a token that cannot be one, and a platform that is not android', async () => {
    const ports = setup();

    const badToken = await registerDevice(ports, { userId: 'u1', token: 'x', platform: 'android' });
    const badPlatform = await registerDevice(ports, { userId: 'u1', token: token(1), platform: 'ios' });

    expect(badToken.ok).toBe(false);
    expect(badPlatform.ok).toBe(false);
    expect(ports.devices.rows).toHaveLength(0);
  });
});

describe('unregisterDevice (FR-8.5)', () => {
  it('retires the caller’s own device', async () => {
    const ports = setup();
    ports.devices.seed('u1', token(1));

    const result = await unregisterDevice(ports, { userId: 'u1', token: token(1) });

    expect(result.ok).toBe(true);
    expect(ports.devices.live('u1')).toEqual([]);
  });

  it('cannot retire someone else’s device, and still succeeds', async () => {
    const ports = setup();
    ports.devices.seed('u1', token(1));

    const result = await unregisterDevice(ports, { userId: 'u2', token: token(1) });

    expect(result.ok).toBe(true);
    expect(ports.devices.live('u1')).toEqual([token(1)]);
  });

  it('succeeds for a token that was never registered', async () => {
    const result = await unregisterDevice(setup(), { userId: 'u1', token: token(9) });
    expect(result.ok).toBe(true);
  });
});

describe('registerDevice and unregisterDevice for Web Push (FR-8.6, D-191)', () => {
  const endpoint = 'https://web.push.apple.com/QGabc123';
  const keys = {
    p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64url'),
    auth: Buffer.alloc(16, 9).toString('base64url'),
  };
  const subscribe = (userId: string, ep = endpoint) => ({
    userId,
    provider: 'webpush',
    subscription: { endpoint: ep, keys },
    userAgent: 'iPhone',
  });

  it('stores the subscription under the endpoint hash and is idempotent', async () => {
    const ports = setup();

    await registerDevice(ports, subscribe('u1'));
    const again = await registerDevice(ports, subscribe('u1'));

    expect(again.ok).toBe(true);
    expect(ports.devices.rows).toHaveLength(1);
    expect(ports.devices.live('u1')).toEqual([webPushDeviceKey(endpoint)]);
    expect(ports.devices.rows[0]?.webPush).toMatchObject({ endpoint, ...keys });
  });

  it('refuses an endpoint off the allow-list and stores nothing', async () => {
    const ports = setup();

    const result = await registerDevice(ports, subscribe('u1', 'https://169.254.169.254/latest'));

    expect(result.ok).toBe(false);
    expect(ports.devices.rows).toHaveLength(0);
  });

  it('counts both providers toward the cap of ten', async () => {
    const ports = setup();
    for (let i = 1; i <= 6; i++) {
      await registerDevice(ports, { userId: 'u1', token: token(i), platform: 'android' });
    }
    for (let i = 1; i <= 6; i++) {
      await registerDevice(ports, subscribe('u1', `https://web.push.apple.com/sub${i}`));
    }

    expect(ports.devices.live('u1')).toHaveLength(MAX_DEVICES_PER_USER);
  });

  it('DELETE by endpoint hash retires the caller’s web device only', async () => {
    const ports = setup();
    await registerDevice(ports, subscribe('u1'));

    await unregisterDevice(ports, { userId: 'u2', token: webPushDeviceKey(endpoint) });
    expect(ports.devices.live('u1')).toHaveLength(1);

    const result = await unregisterDevice(ports, { userId: 'u1', token: webPushDeviceKey(endpoint) });
    expect(result.ok).toBe(true);
    expect(ports.devices.live('u1')).toEqual([]);
  });
});
