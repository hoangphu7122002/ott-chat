import { describe, expect, it } from 'vitest';
import { LocalStorageTokenStorage } from '../src/auth/tokenStorage';

/** A minimal in-memory stand-in for the browser's Storage — no jsdom needed. */
function fakeLocalStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
    clear: () => data.clear(),
    key: (index) => Array.from(data.keys())[index] ?? null,
    get length() {
      return data.size;
    },
  };
}

describe('LocalStorageTokenStorage', () => {
  it('returns null when nothing has been stored yet', async () => {
    const storage = new LocalStorageTokenStorage(fakeLocalStorage());

    await expect(storage.get()).resolves.toBeNull();
  });

  it('returns what was set', async () => {
    const storage = new LocalStorageTokenStorage(fakeLocalStorage());

    await storage.set('token-123');

    await expect(storage.get()).resolves.toBe('token-123');
  });

  it('returns null again after clear', async () => {
    const storage = new LocalStorageTokenStorage(fakeLocalStorage());
    await storage.set('token-123');

    await storage.clear();

    await expect(storage.get()).resolves.toBeNull();
  });

  it('persists independently per underlying Storage instance', async () => {
    const backing = fakeLocalStorage();
    await new LocalStorageTokenStorage(backing).set('token-123');

    const secondHandle = new LocalStorageTokenStorage(backing);

    await expect(secondHandle.get()).resolves.toBe('token-123');
  });
});
