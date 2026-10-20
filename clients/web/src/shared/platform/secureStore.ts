import { isNativeApp } from './isNativeApp';

/**
 * K2: the one key/value store the auth layer writes through (D-97 left
 * `TokenStorage` as the seam; this is the layer under it, shared by the
 * access-token mirror and Supabase's own session storage).
 *
 * Async because the native store is. Two implementations: browser
 * `localStorage` (what the web has always done, same keys, same values) and the
 * Capacitor `Preferences` plugin on a device.
 *
 * "Secure" is aspirational on the native side. `@capacitor/preferences` is
 * `SharedPreferences` / `UserDefaults`: private to the app's sandbox, not
 * hardware-encrypted. The pinned Capacitor 8 line ships no first-party
 * secure-storage plugin; a Keychain/Keystore plugin is a drop-in replacement for
 * `createNativeSecureStore`, and nothing that depends on `SecureStore` changes.
 */
export interface SecureStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Removes everything this store holds (web: only the keys this instance wrote). */
  clear(): Promise<void>;
}

/** The web implementation: browser `localStorage` (or a Storage-compatible fake in tests). */
export function createWebSecureStore(storage: Storage = globalThis.localStorage): SecureStore {
  const written = new Set<string>();
  return {
    get: (key) => Promise.resolve(storage.getItem(key)),
    set: (key, value) => {
      written.add(key);
      storage.setItem(key, value);
      return Promise.resolve();
    },
    remove: (key) => {
      written.delete(key);
      storage.removeItem(key);
      return Promise.resolve();
    },
    clear: () => {
      for (const key of written) storage.removeItem(key);
      written.clear();
      return Promise.resolve();
    },
  };
}

/** The slice of `@capacitor/preferences` the native store uses. */
export interface PreferencesLike {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
  clear(): Promise<void>;
}

/**
 * The native implementation. The plugin is imported dynamically, on first use,
 * so a web bundle never loads it (Vite splits it into its own chunk).
 */
export function createNativeSecureStore(
  loadPreferences: () => Promise<PreferencesLike> = async () => {
    // A plain wrapper, never the plugin Proxy itself: resolving a promise with
    // the Proxy calls its `then`, which throws (see loadAppPlugin).
    const prefs = (await import('@capacitor/preferences')).Preferences;
    return {
      get: (o) => prefs.get(o),
      set: (o) => prefs.set(o),
      remove: (o) => prefs.remove(o),
      clear: () => prefs.clear(),
    };
  },
): SecureStore {
  let loaded: Promise<PreferencesLike> | null = null;
  const preferences = () => (loaded ??= loadPreferences());
  return {
    get: async (key) => (await (await preferences()).get({ key })).value,
    set: async (key, value) => (await preferences()).set({ key, value }),
    remove: async (key) => (await preferences()).remove({ key }),
    clear: async () => (await preferences()).clear(),
  };
}

export interface SecureStoreDeps {
  isNative?: () => boolean;
  web?: () => SecureStore;
  native?: () => SecureStore;
}

/** Native shell: Preferences. Everywhere else: localStorage. */
export function createSecureStore(deps: SecureStoreDeps = {}): SecureStore {
  const {
    isNative = isNativeApp,
    web = () => createWebSecureStore(),
    native = () => createNativeSecureStore(),
  } = deps;
  return isNative() ? native() : web();
}

let shared: SecureStore | null = null;

/** The process-wide store, created on first use. */
export function getSecureStore(): SecureStore {
  return (shared ??= createSecureStore());
}
