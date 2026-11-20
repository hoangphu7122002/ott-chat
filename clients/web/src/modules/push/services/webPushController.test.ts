// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createWebPushController } from '@web/modules/push/services/webPushController';
import type { PushBrowser } from '@web/modules/push/services/webPushBrowser';
import type { DeviceService } from '@web/modules/push/services/deviceService';
import type { WebPushEnv } from '@web/modules/push/model/webPush';

const KEY = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const ENDPOINT = 'https://web.push.apple.com/QGabc';
const SUBSCRIPTION = {
  endpoint: ENDPOINT,
  getKey: (name: 'p256dh' | 'auth') => new Uint8Array(name === 'p256dh' ? [4, 1, 2] : [9, 9]).buffer,
};
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

function setup(
  over: {
    env?: Partial<WebPushEnv>;
    subscribed?: boolean;
    permissionAnswer?: NotificationPermission;
    key?: string | undefined;
    registerOk?: boolean;
  } = {},
) {
  let subscribed = over.subscribed ?? false;
  const env: WebPushEnv = {
    native: false,
    userAgent: 'Chrome',
    maxTouchPoints: 0,
    standalone: false,
    hasServiceWorker: true,
    hasPushManager: true,
    hasNotification: true,
    permission: 'default',
    ...over.env,
  };
  const calls: string[] = [];
  const browser: PushBrowser = {
    env: () => env,
    userAgent: () => 'UA',
    requestPermission: vi.fn(async () => {
      calls.push('requestPermission');
      return over.permissionAnswer ?? 'granted';
    }),
    currentSubscription: vi.fn(async () => (subscribed ? SUBSCRIPTION : null)),
    subscribe: vi.fn(async () => {
      calls.push('subscribe');
      subscribed = true;
      return SUBSCRIPTION;
    }),
    unsubscribe: vi.fn(async () => {
      calls.push('unsubscribe');
      const had = subscribed;
      subscribed = false;
      return had ? ENDPOINT : null;
    }),
  };
  const registered: unknown[] = [];
  const unregistered: string[] = [];
  const devices: DeviceService = {
    register: vi.fn(async (request) => {
      registered.push(request);
      return over.registerOk === false
        ? { ok: false as const, error: { code: 'UNAVAILABLE', message: 'x' } as never }
        : { ok: true as const, value: { registered: true as const } };
    }),
    unregister: vi.fn(async (token) => {
      unregistered.push(token);
      return { ok: true as const, value: undefined };
    }),
  };
  const controller = createWebPushController({
    browser,
    devices,
    vapidPublicKey: () => ('key' in over ? over.key : KEY),
  });
  return { controller, browser, devices, registered, unregistered, calls, isSubscribed: () => subscribed };
}

const ENDPOINT_KEY = createHash('sha256').update(ENDPOINT).digest('hex');

describe('webPushController.enable (D-191)', () => {
  it('asks for permission first, then subscribes and registers the subscription with the server', async () => {
    const t = setup();

    expect(await t.controller.enable()).toBe('on');

    expect(t.calls).toEqual(['requestPermission', 'subscribe']);
    expect(t.registered).toEqual([
      {
        provider: 'webpush',
        subscription: { endpoint: ENDPOINT, keys: { p256dh: 'BAEC', auth: 'CQk' } },
        userAgent: 'UA',
      },
    ]);
  });

  it('does not ask again when the permission is already granted (the tab-level switch got it)', async () => {
    const t = setup({ env: { permission: 'granted' } });
    expect(await t.controller.enable()).toBe('on');
    expect(t.browser.requestPermission).not.toHaveBeenCalled();
  });

  it('a refused or dismissed prompt subscribes to nothing and registers nothing', async () => {
    for (const answer of ['denied', 'default'] as const) {
      const t = setup({ permissionAnswer: answer });
      expect(await t.controller.enable()).toBe('denied');
      expect(t.browser.subscribe).not.toHaveBeenCalled();
      expect(t.registered).toEqual([]);
    }
  });

  it('never prompts where the browser has already said no, or on an iPhone tab, or in a build without the key', async () => {
    for (const t of [
      setup({ env: { permission: 'denied' } }),
      setup({ env: { userAgent: IPHONE } }),
      setup({ key: undefined }),
      setup({ env: { native: true } }),
    ]) {
      await t.controller.enable();
      expect(t.browser.requestPermission).not.toHaveBeenCalled();
      expect(t.browser.subscribe).not.toHaveBeenCalled();
    }
  });

  it('a server that refuses leaves nothing half-on: the browser subscription is dropped', async () => {
    const t = setup({ registerOk: false });
    expect(await t.controller.enable()).toBe('failed');
    expect(t.isSubscribed()).toBe(false);
  });

  it('a push service that cannot be reached is a failure, not a crash', async () => {
    const t = setup();
    vi.mocked(t.browser.subscribe).mockRejectedValueOnce(new Error('AbortError'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await t.controller.enable()).toBe('failed');
    expect(t.registered).toEqual([]);
  });
});

describe('webPushController.disable, detach and start', () => {
  it('disable drops the subscription and retires the device by the endpoint hash', async () => {
    const t = setup({ subscribed: true });
    await t.controller.disable();
    expect(t.isSubscribed()).toBe(false);
    expect(t.unregistered).toEqual([ENDPOINT_KEY]);
  });

  it('disable with no subscription calls nothing on the server', async () => {
    const t = setup({ subscribed: false });
    await t.controller.disable();
    expect(t.unregistered).toEqual([]);
  });

  it('detach (before sign-out) does the same, and never throws', async () => {
    const t = setup({ subscribed: true });
    await t.controller.detach();
    expect(t.unregistered).toEqual([ENDPOINT_KEY]);

    const broken = setup({ subscribed: true });
    vi.mocked(broken.browser.unsubscribe).mockRejectedValueOnce(new Error('boom'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(broken.controller.detach()).resolves.toBeUndefined();
  });

  it('detach does nothing in the native app', async () => {
    const t = setup({ subscribed: true, env: { native: true } });
    await t.controller.detach();
    expect(t.browser.unsubscribe).not.toHaveBeenCalled();
  });

  it('start re-registers an existing subscription, and never creates one or prompts', async () => {
    const t = setup({ subscribed: true, env: { permission: 'granted' } });
    await t.controller.start();
    expect(t.registered).toHaveLength(1);
    expect(t.browser.subscribe).not.toHaveBeenCalled();
    expect(t.browser.requestPermission).not.toHaveBeenCalled();
  });

  it('start does nothing without a subscription, or without the permission', async () => {
    const none = setup({ subscribed: false, env: { permission: 'granted' } });
    await none.controller.start();
    const undecided = setup({ subscribed: true, env: { permission: 'default' } });
    await undecided.controller.start();
    expect(none.registered).toEqual([]);
    expect(undecided.registered).toEqual([]);
  });

  it('status reports support and whether this browser is subscribed', async () => {
    expect(await setup({ subscribed: true }).controller.status()).toEqual({
      support: 'ready',
      subscribed: true,
    });
    expect(await setup({ env: { userAgent: IPHONE } }).controller.status()).toEqual({
      support: 'needs-install',
      subscribed: false,
    });
  });
});
