// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/shared/platform/backButton.test.ts
import { describe, expect, it, vi } from 'vitest';
import { decideBack, minimizeApp, onBackButton } from '@web/shared/platform';
import type { AppPluginLike } from '@web/shared/platform/appPlugin';

describe('decideBack (K2)', () => {
  it('minimizes at the root, whatever the history holds', () => {
    expect(decideBack({ pathname: '/', canGoBack: false })).toBe('minimize');
    expect(decideBack({ pathname: '/', canGoBack: true })).toBe('minimize');
  });

  it('goes back in router history anywhere else', () => {
    expect(decideBack({ pathname: '/c/abc', canGoBack: true })).toBe('back');
    expect(decideBack({ pathname: '/profile', canGoBack: true })).toBe('back');
  });

  it('goes home, not out of the app, when a deep link was the first entry', () => {
    expect(decideBack({ pathname: '/c/abc', canGoBack: false })).toBe('home');
  });
});

function fakeApp() {
  let backCb: (() => void) | undefined;
  const remove = vi.fn(async () => {});
  const app = {
    addListener: vi.fn(async (event: string, cb: () => void) => {
      if (event === 'backButton') backCb = cb;
      return { remove };
    }),
    getLaunchUrl: vi.fn(),
    minimizeApp: vi.fn(async () => {}),
  } as unknown as AppPluginLike;
  return { app, press: () => backCb?.(), remove };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('onBackButton / minimizeApp', () => {
  it('native: the handler runs on each hardware press, and the listener is removed on unsubscribe', async () => {
    const { app, press, remove } = fakeApp();
    const handler = vi.fn();

    const stop = onBackButton(handler, { isNative: () => true, loadApp: async () => app });
    await flush();
    press();
    press();
    expect(handler).toHaveBeenCalledTimes(2);

    stop();
    await flush();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('web: registers nothing and loads nothing', async () => {
    const loadApp = vi.fn();
    const stop = onBackButton(vi.fn(), { isNative: () => false, loadApp });
    stop();
    await minimizeApp({ isNative: () => false, loadApp });
    expect(loadApp).not.toHaveBeenCalled();
  });

  it('native: minimizeApp calls the plugin, and swallows a platform that cannot', async () => {
    const { app } = fakeApp();
    await minimizeApp({ isNative: () => true, loadApp: async () => app });
    expect(app.minimizeApp).toHaveBeenCalledTimes(1);

    await expect(
      minimizeApp({
        isNative: () => true,
        loadApp: async () => ({ ...app, minimizeApp: () => Promise.reject(new Error('unimplemented')) }),
      }),
    ).resolves.toBeUndefined();
  });
});
