import type { SupportedStorage } from '@supabase/supabase-js';
import { createSecureStore, isNativeApp } from '@web/shared/platform';
import type { SecureStore } from '@web/shared/platform';

/**
 * Supabase's own session storage (D-97, QA-6) — handed to `createClient` as
 * `auth.storage` in place of the `localStorage` it would otherwise touch
 * directly. A plain passthrough for everything Supabase itself does: nothing
 * about how it reads or writes its session (`sb-<ref>-auth-token`, its PKCE
 * verifiers, `...-user`) changes.
 *
 * What it adds is `clearAll()` — the escape hatch `signOut.ts` reaches for
 * when Supabase's own network `signOut()` call cannot be trusted to have
 * removed its session (D-119 §19): `GoTrueClient._signOut` reads the current
 * session before revoking it server-side, and if that read itself fails —
 * which a slow or erroring GoTrue under load makes far likelier than it
 * sounds — it returns without ever calling its own `_removeSession()`, so
 * Supabase's session key survives "Sign out" indefinitely (a reload would
 * silently sign the user back in). `clearAll()` needs no key name to do it:
 * only what this storage has actually written, so it works whatever
 * Supabase's key happens to be, without this module hard-coding its format.
 */
export interface AuthStorage extends SupportedStorage {
  /**
   * Removes every key this storage has ever set. Returns a promise only on a
   * native shell, where the removal is asynchronous; on the web it is the same
   * synchronous call it always was.
   */
  clearAll(): void | Promise<void>;
}

/**
 * K2: Supabase's session storage for the current platform. The web gets exactly
 * what it always had (`createAuthStorage()` over `localStorage`, synchronous);
 * a native shell gets one backed by `SecureStore` (Capacitor Preferences),
 * because a WebView's `localStorage` can be evicted by the OS and is not where a
 * device keeps a credential. Supabase accepts an async `getItem`/`setItem`.
 */
export function createDefaultAuthStorage(
  deps: { isNative?: () => boolean; store?: () => SecureStore } = {},
): AuthStorage {
  const { isNative = isNativeApp, store = createSecureStore } = deps;
  return isNative() ? createSecureAuthStorage(store()) : createAuthStorage();
}

/** `AuthStorage` over a `SecureStore`; `clearAll` clears the whole store (it holds nothing but auth). */
export function createSecureAuthStorage(store: SecureStore): AuthStorage {
  return {
    getItem: (key) => store.get(key),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.remove(key),
    clearAll: () => store.clear(),
  };
}

export function createAuthStorage(storage: Storage = defaultBackingStorage()): AuthStorage {
  const keys = new Set<string>();
  return {
    getItem: (key) => storage.getItem(key),
    setItem: (key, value) => {
      keys.add(key);
      storage.setItem(key, value);
    },
    removeItem: (key) => {
      keys.delete(key);
      storage.removeItem(key);
    },
    clearAll: () => {
      for (const key of keys) storage.removeItem(key);
      keys.clear();
    },
  };
}

/**
 * `globalThis.localStorage` where it exists (every browser this app runs
 * in); an in-memory stand-in everywhere else (unit tests, and any other
 * non-browser context this module gets imported into) — Supabase's own
 * default storage falls back the same way, and this module is constructed
 * at import time (`supabaseClient.ts`'s module-level `supabase`), so it must
 * never throw just for having been imported outside a browser.
 */
function defaultBackingStorage(): Storage {
  if (typeof localStorage !== 'undefined') return localStorage;
  const memory = new Map<string, string>();
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, value);
    },
    removeItem: (key) => {
      memory.delete(key);
    },
    clear: () => memory.clear(),
    key: (index) => [...memory.keys()][index] ?? null,
    get length() {
      return memory.size;
    },
  };
}
