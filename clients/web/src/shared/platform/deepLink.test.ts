// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/shared/platform/deepLink.test.ts
import { describe, expect, it, vi } from 'vitest';
import { conversationPath, onAppUrlOpen, parseDeepLink } from '@web/shared/platform';
import type { AppPluginLike } from '@web/shared/platform/appPlugin';

describe('parseDeepLink (K2)', () => {
  it.each([
    ['ottchat://c/abc123', 'abc123'],
    ['ottchat://c/0f8fad5b-d9cb-469f-a165-70867728950e', '0f8fad5b-d9cb-469f-a165-70867728950e'],
    ['ottchat://c/abc123/', 'abc123'],
    ['ottchat://c/abc123?ref=push', 'abc123'],
    ['OTTCHAT://c/abc123', 'abc123'],
    ['https://chat.phufamily.com/c/abc123', 'abc123'],
    ['https://chat.phufamily.com/c/abc123#top', 'abc123'],
    ['https://chat.phufamily.com/c/abc%2Ddef', 'abc-def'],
  ])('%s -> %s', (url, id) => {
    expect(parseDeepLink(url)).toBe(id);
  });

  it.each([
    'ottchat://c/',
    'ottchat://c',
    'ottchat://profile',
    'ottchat://x/abc123',
    'ottchat://c/abc/info',
    'https://chat.phufamily.com/',
    'https://chat.phufamily.com/profile',
    'https://chat.phufamily.com/c/',
    'http://chat.phufamily.com/c/abc123',
    'https://evil.example/c/abc123',
    'https://chat.phufamily.com.evil.example/c/abc123',
    'https://evil.example/?u=https://chat.phufamily.com/c/abc123',
    'https://chat.phufamily.com/c/a%2Fb',
    'https://chat.phufamily.com/c/..%2F..%2Fprofile',
    'https://chat.phufamily.com/c/%E0%A4%A',
    'ottchat://c/<script>',
    '',
  ])('rejects %s', (url) => {
    expect(parseDeepLink(url)).toBeNull();
  });

  it('builds the in-app path, encoded', () => {
    expect(conversationPath('abc-123')).toBe('/c/abc-123');
  });
});

function fakeApp(launchUrl?: string) {
  const listeners = new Map<string, (event: { url: string }) => void>();
  const remove = vi.fn(async () => {});
  const app = {
    addListener: vi.fn(async (event: string, cb: (event: { url: string }) => void) => {
      listeners.set(event, cb);
      return { remove };
    }),
    getLaunchUrl: vi.fn(async () => (launchUrl ? { url: launchUrl } : undefined)),
    minimizeApp: vi.fn(async () => {}),
  } as unknown as AppPluginLike;
  return { app, listeners, remove };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('onAppUrlOpen', () => {
  it('delivers urls opened while running, and the cold-start launch url', async () => {
    const { app, listeners } = fakeApp('ottchat://c/cold');
    const handler = vi.fn();

    onAppUrlOpen(handler, { isNative: () => true, loadApp: async () => app });
    await flush();

    expect(handler).toHaveBeenCalledWith('ottchat://c/cold');
    listeners.get('appUrlOpen')?.({ url: 'ottchat://c/warm' });
    expect(handler).toHaveBeenLastCalledWith('ottchat://c/warm');
  });

  it('removes the listener on unsubscribe, even one asked to stop before it registered', async () => {
    const { app, remove } = fakeApp();
    const stop = onAppUrlOpen(vi.fn(), { isNative: () => true, loadApp: async () => app });
    stop();
    stop();
    await flush();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('is a no-op on the web: nothing is loaded', async () => {
    const loadApp = vi.fn();
    const stop = onAppUrlOpen(vi.fn(), { isNative: () => false, loadApp });
    stop();
    await flush();
    expect(loadApp).not.toHaveBeenCalled();
  });
});
