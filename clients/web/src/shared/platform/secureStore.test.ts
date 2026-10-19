// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/shared/platform/secureStore.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultAuthStorage } from '@web/modules/auth/services/authStorage';
import {
  LocalStorageTokenStorage,
  SecureStoreTokenStorage,
  createTokenStorage,
} from '@web/modules/auth/services/tokenStorage';
import { createSecureStore, isNativeApp } from '@web/shared/platform';

/** A mocked `@capacitor/preferences`: the native side's whole storage. */
const nativeKv = vi.hoisted(() => new Map<string, string>());
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: nativeKv.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => {
      nativeKv.set(key, value);
    },
    remove: async ({ key }: { key: string }) => {
      nativeKv.delete(key);
    },
    clear: async () => {
      nativeKv.clear();
    },
  },
}));

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

let local: Storage;

beforeEach(() => {
  nativeKv.clear();
  local = memoryStorage();
  vi.stubGlobal('localStorage', local);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function pretendNative(isNative = true) {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => isNative });
}

describe('isNativeApp', () => {
  it('is false in a browser, where no Capacitor global exists', () => {
    expect(isNativeApp()).toBe(false);
  });

  it('is false for the Capacitor web runtime (a PWA), true only inside a native shell', () => {
    pretendNative(false);
    expect(isNativeApp()).toBe(false);
    pretendNative(true);
    expect(isNativeApp()).toBe(true);
  });
});

describe('createSecureStore: the platform switch', () => {
  it('on the web, writes to localStorage and never touches Preferences', async () => {
    const store = createSecureStore();

    await store.set('k', 'v');

    expect(local.getItem('k')).toBe('v');
    expect(nativeKv.size).toBe(0);
    expect(await store.get('k')).toBe('v');
    expect(await store.get('absent')).toBeNull();
    await store.remove('k');
    expect(local.getItem('k')).toBeNull();
  });

  it('in a native shell, writes to Capacitor Preferences and never touches localStorage', async () => {
    pretendNative();
    const store = createSecureStore();

    await store.set('k', 'v');

    expect(nativeKv.get('k')).toBe('v');
    expect(local.length).toBe(0);
    expect(await store.get('k')).toBe('v');
    expect(await store.get('absent')).toBeNull();
    await store.remove('k');
    expect(nativeKv.has('k')).toBe(false);
  });

  it('clear() empties the native store; on the web it removes only what that store wrote', async () => {
    local.setItem('unrelated', 'keep');
    const web = createSecureStore();
    await web.set('mine', '1');
    await web.clear();
    expect(local.getItem('mine')).toBeNull();
    expect(local.getItem('unrelated')).toBe('keep');

    pretendNative();
    const native = createSecureStore();
    await native.set('a', '1');
    await native.set('b', '2');
    await native.clear();
    expect(nativeKv.size).toBe(0);
  });

  it('decides per call, from the injected predicate', () => {
    const web = { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() };
    const native = { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() };
    expect(createSecureStore({ isNative: () => true, web: () => web, native: () => native })).toBe(native);
    expect(createSecureStore({ isNative: () => false, web: () => web, native: () => native })).toBe(web);
  });
});

describe('token storage follows the platform (D-97)', () => {
  it('web: the unchanged LocalStorageTokenStorage, same key', async () => {
    const storage = createTokenStorage();
    expect(storage).toBeInstanceOf(LocalStorageTokenStorage);

    await storage.set('tok');
    expect(local.getItem('ott.auth.token')).toBe('tok');
    expect(await storage.get()).toBe('tok');
    await storage.clear();
    expect(await storage.get()).toBeNull();
  });

  it('native: SecureStoreTokenStorage over Preferences, same key', async () => {
    pretendNative();
    const storage = createTokenStorage();
    expect(storage).toBeInstanceOf(SecureStoreTokenStorage);

    await storage.set('tok');
    expect(nativeKv.get('ott.auth.token')).toBe('tok');
    expect(local.length).toBe(0);
    expect(await storage.get()).toBe('tok');
    await storage.clear();
    expect(await storage.get()).toBeNull();
  });
});

describe("Supabase's session storage follows the platform", () => {
  it('web: synchronous, over the web storage, clearAll is the old synchronous call', () => {
    const storage = createDefaultAuthStorage();
    storage.setItem('sb-x-auth-token', 'session');
    expect(storage.getItem('sb-x-auth-token')).toBe('session');
    expect(storage.clearAll()).toBeUndefined();
    expect(storage.getItem('sb-x-auth-token')).toBeNull();
  });

  it('native: backed by Preferences; clearAll is awaitable and removes the session', async () => {
    pretendNative();
    const storage = createDefaultAuthStorage();

    await storage.setItem('sb-x-auth-token', 'session');
    expect(nativeKv.get('sb-x-auth-token')).toBe('session');
    expect(await storage.getItem('sb-x-auth-token')).toBe('session');

    await storage.clearAll();
    expect(nativeKv.size).toBe(0);
    expect(local.length).toBe(0);
  });
});
