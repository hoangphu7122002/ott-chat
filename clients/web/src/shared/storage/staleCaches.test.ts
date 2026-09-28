// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/shared/storage/staleCaches.test.ts
// Installs every IDB* global idb checks with instanceof; indexedDB itself is replaced per test.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { databaseName, openClientStorage } from './indexedDbStorage';
import { CACHE_OWNER_KEY, deleteOtherUsersCaches, openOwnClientStorage } from './staleCaches';

const names = async () => (await indexedDB.databases()).map((database) => database.name).sort();

/** A `Storage` stand-in: there is no jsdom, so `localStorage` is ours to set. */
function memoryLocalStorage(): Storage {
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

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', memoryLocalStorage());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('deleteOtherUsersCaches (D-119, Q-2)', () => {
  it("B signing in after A's session ended unseen (no sign-out) deletes A's cache", async () => {
    // A's tab: cached, then the session is lost — no sign-out, so nothing wiped.
    const left = await openClientStorage('alice');
    await left.chat.saveSyncCursor(9);
    expect(await names()).toEqual([databaseName('alice')]);

    const storage = await openOwnClientStorage('bob');
    await storage.chat.saveSyncCursor(1);

    // A's connection was still open; T1's `blocking()` let the delete through.
    expect(await names()).toEqual([databaseName('bob')]);
  });

  it("keeps the signing-in user's own cache, and databases that are not caches", async () => {
    const own = await openClientStorage('bob');
    await own.chat.saveSyncCursor(4);
    (await openDB('something-else', 1)).close();

    await deleteOtherUsersCaches('bob');

    expect(await names()).toEqual([databaseName('bob'), 'something-else']);
    expect((await (await openClientStorage('bob')).chat.load()).syncCursor).toBe(4);
  });

  it("without indexedDB.databases(), deletes the last cache owner's database from the marker", async () => {
    await openOwnClientStorage('alice');
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBe('alice');
    const factory = indexedDB;
    const deleteDatabase = vi.spyOn(factory, 'deleteDatabase');
    // Stands in for a browser that cannot list databases.
    vi.stubGlobal('indexedDB', Object.assign(Object.create(factory) as IDBFactory, { databases: undefined }));

    await deleteOtherUsersCaches('bob');

    expect(deleteDatabase).toHaveBeenCalledWith(databaseName('alice'));
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBe('bob');
  });

  it('never throws: a failed delete must not stop sign-in', async () => {
    vi.stubGlobal('indexedDB', {
      databases: () => Promise.reject(new Error('refused')),
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(deleteOtherUsersCaches('bob')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('where IndexedDB does not exist, there is nothing to delete', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await expect(deleteOtherUsersCaches('bob')).resolves.toBeUndefined();
  });
});
