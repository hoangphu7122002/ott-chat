// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/routes/nativeShell.test.ts
import { describe, expect, it, vi } from 'vitest';
import { handleBack, handleDeepLink, handlePushTap, startNativeShell } from './nativeShell';
import type { NativeShellPlatform, ShellHistory } from './nativeShell';

function fakeHistory(pathname: string, canGoBack: boolean) {
  const history = {
    location: { pathname },
    canGoBack: () => canGoBack,
    back: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
  };
  return history as unknown as ShellHistory & typeof history;
}

function fakePlatform(isNative: boolean) {
  const handlers: { back?: () => void; url?: (url: string) => void; tap?: (path: string) => void } = {};
  const stopBack = vi.fn();
  const stopLinks = vi.fn();
  const stopTap = vi.fn();
  const platform: NativeShellPlatform = {
    isNativeApp: () => isNative,
    onBackButton: vi.fn((handler) => {
      handlers.back = handler;
      return stopBack;
    }),
    onAppUrlOpen: vi.fn((handler) => {
      handlers.url = handler;
      return stopLinks;
    }),
    onPushTap: vi.fn((handler) => {
      handlers.tap = handler;
      return stopTap;
    }),
    minimizeApp: vi.fn(async () => {}),
    applySafeAreaAndStatusBar: vi.fn(async () => {}),
  };
  return { platform, handlers, stopBack, stopLinks, stopTap };
}

describe('handleBack: hardware back routing (K2)', () => {
  it('goes back in router history from a thread', () => {
    const history = fakeHistory('/c/abc', true);
    const { platform } = fakePlatform(true);

    handleBack(history, platform);

    expect(history.back).toHaveBeenCalledTimes(1);
    expect(platform.minimizeApp).not.toHaveBeenCalled();
  });

  it('minimizes at the root and leaves history alone', () => {
    const history = fakeHistory('/', true);
    const { platform } = fakePlatform(true);

    handleBack(history, platform);

    expect(platform.minimizeApp).toHaveBeenCalledTimes(1);
    expect(history.back).not.toHaveBeenCalled();
    expect(history.replace).not.toHaveBeenCalled();
  });

  it('replaces with / when a deep link left nothing to go back to', () => {
    const history = fakeHistory('/c/abc', false);
    const { platform } = fakePlatform(true);

    handleBack(history, platform);

    expect(history.replace).toHaveBeenCalledWith('/');
    expect(platform.minimizeApp).not.toHaveBeenCalled();
  });
});

describe('handleDeepLink (K2)', () => {
  it('pushes the conversation for both link shapes', () => {
    const history = fakeHistory('/', false);

    handleDeepLink('ottchat://c/abc123', history);
    handleDeepLink('https://chat.phufamily.com/c/def456', history);

    expect(history.push).toHaveBeenNthCalledWith(1, '/c/abc123');
    expect(history.push).toHaveBeenNthCalledWith(2, '/c/def456');
  });

  it('opens a friend QR or a group invite from the custom scheme and the production host only (D-175, D-176)', () => {
    const history = fakeHistory('/', false);
    const token = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';

    handleDeepLink(`ottchat://add/${token}`, history);
    handleDeepLink(`https://chat.phufamily.com/join/${token}`, history);
    handleDeepLink(`https://evil.example/add/${token}`, history);
    handleDeepLink(`ottchat://add/short`, history);

    expect(history.push).toHaveBeenCalledTimes(2);
    expect(history.push).toHaveBeenNthCalledWith(1, `/add/${token}`);
    expect(history.push).toHaveBeenNthCalledWith(2, `/join/${token}`);
  });

  it('ignores a link that is not a conversation, and one already on screen', () => {
    const history = fakeHistory('/c/abc123', true);

    handleDeepLink('https://evil.example/c/abc123', history);
    handleDeepLink('ottchat://profile', history);
    handleDeepLink('ottchat://c/abc123', history);

    expect(history.push).not.toHaveBeenCalled();
  });
});

describe('startNativeShell', () => {
  it('native: applies the chrome, routes Back and deep links, and tears both down', () => {
    const history = fakeHistory('/c/abc', true);
    const { platform, handlers, stopBack, stopLinks, stopTap } = fakePlatform(true);

    const stop = startNativeShell(history, platform);

    expect(platform.applySafeAreaAndStatusBar).toHaveBeenCalledTimes(1);
    handlers.back?.();
    expect(history.back).toHaveBeenCalledTimes(1);
    handlers.url?.('ottchat://c/xyz');
    expect(history.push).toHaveBeenCalledWith('/c/xyz');
    handlers.tap?.('/c/from-push');
    expect(history.push).toHaveBeenCalledWith('/c/from-push');

    stop();
    expect(stopBack).toHaveBeenCalledTimes(1);
    expect(stopLinks).toHaveBeenCalledTimes(1);
    expect(stopTap).toHaveBeenCalledTimes(1);
  });

  it('web: registers nothing at all', () => {
    const history = fakeHistory('/', false);
    const { platform } = fakePlatform(false);

    startNativeShell(history, platform)();

    expect(platform.applySafeAreaAndStatusBar).not.toHaveBeenCalled();
    expect(platform.onBackButton).not.toHaveBeenCalled();
    expect(platform.onAppUrlOpen).not.toHaveBeenCalled();
    expect(platform.onPushTap).not.toHaveBeenCalled();
  });
});

describe('handlePushTap (D-189)', () => {
  it('opens the conversation the notification named, pushed so Back returns', () => {
    const history = fakeHistory('/', false);

    handlePushTap('/c/abc123', history);

    expect(history.push).toHaveBeenCalledWith('/c/abc123');
  });

  it('does nothing when that conversation is already on screen', () => {
    const history = fakeHistory('/c/abc123', true);

    handlePushTap('/c/abc123', history);

    expect(history.push).not.toHaveBeenCalled();
  });
});
