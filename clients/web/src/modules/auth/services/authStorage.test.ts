// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/auth/services/authStorage.test.ts
import { describe, expect, it } from 'vitest';
import { createAuthStorage } from '@web/modules/auth/services/authStorage';

/** A `Storage` stand-in: there is no jsdom, so `localStorage` is ours to set. */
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

describe('createAuthStorage (D-97, QA-6)', () => {
  it('is a plain passthrough to the underlying storage', () => {
    const backing = memoryStorage();
    const storage = createAuthStorage(backing);

    storage.setItem('sb-127-auth-token', '{"a":1}');

    expect(backing.getItem('sb-127-auth-token')).toBe('{"a":1}');
    expect(storage.getItem('sb-127-auth-token')).toBe('{"a":1}');

    storage.removeItem('sb-127-auth-token');
    expect(backing.getItem('sb-127-auth-token')).toBeNull();
  });

  it('clearAll() removes every key this storage has set, whatever Supabase named them', () => {
    const backing = memoryStorage();
    const storage = createAuthStorage(backing);
    storage.setItem('sb-127-auth-token', '{"a":1}');
    storage.setItem('sb-127-auth-token-code-verifier', 'abc');
    backing.setItem('untouched-by-this-storage', 'keep');

    storage.clearAll();

    expect(backing.getItem('sb-127-auth-token')).toBeNull();
    expect(backing.getItem('sb-127-auth-token-code-verifier')).toBeNull();
    // Not this storage's to remove: never written through it.
    expect(backing.getItem('untouched-by-this-storage')).toBe('keep');
  });

  it('clearAll() forgets what it removed: a second call touches nothing new', () => {
    const backing = memoryStorage();
    const storage = createAuthStorage(backing);
    storage.setItem('sb-127-auth-token', '{"a":1}');
    storage.clearAll();
    storage.setItem('sb-127-auth-token', '{"b":2}');

    storage.clearAll();

    expect(backing.getItem('sb-127-auth-token')).toBeNull();
  });

  it('a key removed directly (not through this storage) is dropped from tracking too', () => {
    const backing = memoryStorage();
    const storage = createAuthStorage(backing);
    storage.setItem('sb-127-auth-token', '{"a":1}');
    storage.removeItem('sb-127-auth-token');
    backing.setItem('sb-127-auth-token', '{"restored-elsewhere":true}');

    storage.clearAll();

    // Not tracked any more after the explicit removeItem — clearAll leaves
    // whatever wrote it back alone, rather than reaching for a stale key.
    expect(backing.getItem('sb-127-auth-token')).toBe('{"restored-elsewhere":true}');
  });
});
