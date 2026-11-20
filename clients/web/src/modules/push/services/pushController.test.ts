// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push
import { describe, expect, it, vi } from 'vitest';
import { createPushController } from '@web/modules/push/services/pushController';
import type { DeviceService } from '@web/modules/push/services/deviceService';
import type { PushPrefs } from '@web/modules/push/services/pushPrefs';
import type { OsPermission, PushPluginLike } from '@web/shared/platform';

function setup(
  options: {
    permission?: OsPermission;
    requestResult?: OsPermission;
    wanted?: boolean;
    asked?: boolean;
    token?: string | null;
    native?: boolean;
  } = {},
) {
  let permission: OsPermission = options.permission ?? 'granted';
  const requestResult = options.requestResult ?? 'granted';
  let onToken: ((token: string) => void) | undefined;
  const push: PushPluginLike = {
    checkPermissions: vi.fn(async () => permission),
    requestPermissions: vi.fn(async () => {
      permission = requestResult;
      return permission;
    }),
    register: vi.fn(async () => {}),
    unregister: vi.fn(async () => {}),
    addRegistrationListener: vi.fn(async (handler) => {
      onToken = handler;
      return { remove: async () => {} };
    }),
    addRegistrationErrorListener: vi.fn(async () => ({ remove: async () => {} })),
    addTapListener: vi.fn(async () => ({ remove: async () => {} })),
  };
  const registered: unknown[] = [];
  const unregistered: string[] = [];
  const devices: DeviceService = {
    register: vi.fn(async (request) => {
      registered.push(request);
      return { ok: true as const, value: { registered: true as const } };
    }),
    unregister: vi.fn(async (token) => {
      unregistered.push(token);
      return { ok: true as const, value: undefined };
    }),
  };
  const state = {
    wanted: options.wanted ?? true,
    asked: options.asked ?? false,
    token: options.token ?? null,
  };
  const prefs: PushPrefs = {
    readWanted: () => state.wanted,
    writeWanted: (v) => void (state.wanted = v),
    readAsked: () => state.asked,
    writeAsked: (v) => void (state.asked = v),
    readToken: () => state.token,
    writeToken: (v) => void (state.token = v),
  };
  const controller = createPushController({
    isNative: () => options.native ?? true,
    loadPush: async () => push,
    devices,
    prefs,
    appVersion: async () => '1.7',
  });
  return { controller, push, devices, registered, unregistered, state, token: (t: string) => onToken?.(t) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('PushController.start (D-189)', () => {
  it('registers with FCM when allowed, and tells the server the token it gets, with the app version', async () => {
    const t = setup();

    await t.controller.start();
    t.token('tok-1');
    await settle();

    expect(t.push.register).toHaveBeenCalledTimes(1);
    expect(t.registered).toEqual([{ token: 'tok-1', platform: 'android', appVersion: '1.7' }]);
    expect(t.state.token).toBe('tok-1');
  });

  it('asks Android once, the first time, then registers if the person agrees', async () => {
    const t = setup({ permission: 'prompt', requestResult: 'granted' });

    await t.controller.start();

    expect(t.push.requestPermissions).toHaveBeenCalledTimes(1);
    expect(t.push.register).toHaveBeenCalledTimes(1);
    expect(t.state.asked).toBe(true);
  });

  it('does not register when the person says no, and never asks again by itself', async () => {
    const t = setup({ permission: 'prompt', requestResult: 'denied' });
    await t.controller.start();
    expect(t.push.register).not.toHaveBeenCalled();

    await t.controller.start();

    expect(t.push.requestPermissions).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the person switched it off', async () => {
    const t = setup({ wanted: false });

    await t.controller.start();

    expect(t.push.register).not.toHaveBeenCalled();
    expect(t.push.requestPermissions).not.toHaveBeenCalled();
  });

  it('does nothing outside the installed app', async () => {
    const t = setup({ native: false });

    await t.controller.start();

    expect(t.push.register).not.toHaveBeenCalled();
  });

  it('a token refresh registers the new token and retires the old one', async () => {
    const t = setup({ token: 'old-token' });
    await t.controller.start();

    t.token('new-token');
    await settle();

    expect(t.registered).toEqual([{ token: 'new-token', platform: 'android', appVersion: '1.7' }]);
    expect(t.unregistered).toEqual(['old-token']);
    expect(t.state.token).toBe('new-token');
  });

  it('the same token again (every launch) is registered, and nothing is retired', async () => {
    const t = setup({ token: 'same' });
    await t.controller.start();

    t.token('same');
    await settle();

    expect(t.registered).toHaveLength(1);
    expect(t.unregistered).toEqual([]);
  });

  it('a failed registration is swallowed: chat keeps working and the next launch tries again', async () => {
    const t = setup();
    vi.mocked(t.devices.register).mockResolvedValueOnce({
      ok: false,
      error: { code: 'NETWORK', message: 'x' },
    });
    await t.controller.start();

    t.token('tok');
    await settle();

    expect(t.state.token).toBe('tok'); // remembered, so a later sign-out can still retire it
  });

  it('a token that arrives after the person switched push off is not sent to the server', async () => {
    const t = setup({ wanted: false });
    await t.controller.enable().catch(() => undefined);
    t.state.wanted = false;

    t.token('late');
    await settle();

    expect(t.registered).toEqual([]);
  });

  it('survives the plugin throwing — push is unavailable, nothing else is', async () => {
    const t = setup();
    vi.mocked(t.push.register).mockRejectedValueOnce(new Error('no google-services'));

    await expect(t.controller.start()).resolves.toBeUndefined();
  });
});

describe('PushController.enable / disable / detach (D-189)', () => {
  it('enable asks Android when it has not agreed, registers if it does, and reports where that left permission', async () => {
    const t = setup({ permission: 'prompt', requestResult: 'granted', wanted: false });

    expect(await t.controller.enable()).toBe('granted');

    expect(t.state.wanted).toBe(true);
    expect(t.push.register).toHaveBeenCalledTimes(1);
  });

  it('enable reports a refusal and registers nothing', async () => {
    const t = setup({ permission: 'prompt', requestResult: 'denied', wanted: false });

    expect(await t.controller.enable()).toBe('denied');

    expect(t.push.register).not.toHaveBeenCalled();
  });

  it('disable retires this device on the server, drops the FCM token, and remembers the choice', async () => {
    const t = setup({ token: 'tok' });

    await t.controller.disable();

    expect(t.unregistered).toEqual(['tok']);
    expect(t.push.unregister).toHaveBeenCalledTimes(1);
    expect(t.state.wanted).toBe(false);
    expect(t.state.token).toBeNull();
  });

  it('detach (before sign-out) retires the device on the server but keeps the person’s choice', async () => {
    const t = setup({ token: 'tok' });

    await t.controller.detach();

    expect(t.unregistered).toEqual(['tok']);
    expect(t.state.wanted).toBe(true);
    expect(t.state.token).toBeNull();
  });

  it('detach with no token is a no-op', async () => {
    const t = setup({ token: null });

    await t.controller.detach();

    expect(t.unregistered).toEqual([]);
  });

  it('status reads the switch and Android’s permission; off the app it says nothing is allowed', async () => {
    expect(await setup({ permission: 'denied' }).controller.status()).toEqual({
      wanted: true,
      permission: 'denied',
    });
    expect(await setup({ native: false }).controller.status()).toEqual({
      wanted: false,
      permission: 'denied',
    });
  });
});
