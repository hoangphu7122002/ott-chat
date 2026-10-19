import { createSecureStore, isNativeApp } from '@web/shared/platform';
import type { SecureStore } from '@web/shared/platform';

/**
 * D-97: the auth token's storage is an interface, not a `localStorage` call
 * scattered through the app. The web build's implementation below is one of
 * potentially several — the packaged Tauri build swaps in a secure-store
 * implementation later without touching anything that depends on this
 * interface.
 */
export interface TokenStorage {
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
  clear(): Promise<void>;
}

const STORAGE_KEY = 'ott.auth.token';

/** The web implementation: browser `localStorage` (or a Storage-compatible fake in tests). */
export class LocalStorageTokenStorage implements TokenStorage {
  constructor(private readonly storage: Storage = globalThis.localStorage) {}

  get(): Promise<string | null> {
    return Promise.resolve(this.storage.getItem(STORAGE_KEY));
  }

  set(token: string): Promise<void> {
    this.storage.setItem(STORAGE_KEY, token);
    return Promise.resolve();
  }

  clear(): Promise<void> {
    this.storage.removeItem(STORAGE_KEY);
    return Promise.resolve();
  }
}

/** K2: the native implementation, over `SecureStore` (Capacitor Preferences). Same key as the web. */
export class SecureStoreTokenStorage implements TokenStorage {
  constructor(private readonly store: SecureStore) {}

  get(): Promise<string | null> {
    return this.store.get(STORAGE_KEY);
  }

  set(token: string): Promise<void> {
    return this.store.set(STORAGE_KEY, token);
  }

  clear(): Promise<void> {
    return this.store.remove(STORAGE_KEY);
  }
}

/**
 * The token storage for the current platform. The web is exactly what it was:
 * a `LocalStorageTokenStorage`. Only a native shell gets the `SecureStore` one.
 */
export function createTokenStorage(
  deps: { isNative?: () => boolean; store?: () => SecureStore } = {},
): TokenStorage {
  const { isNative = isNativeApp, store = createSecureStore } = deps;
  return isNative() ? new SecureStoreTokenStorage(store()) : new LocalStorageTokenStorage();
}
