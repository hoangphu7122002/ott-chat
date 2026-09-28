// Run: pnpm exec vitest run clients/web/src/shared/storage/indexedDbStorage.test.ts
// Installs every IDB* global idb checks with instanceof; indexedDB itself is replaced per test.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeClientStorageContract } from './clientStorage.contract';
import { databaseName, openClientStorage } from './indexedDbStorage';

// A fresh, empty IndexedDB per test; no jsdom, so the global is ours to set.
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describeClientStorageContract('IndexedDB', openClientStorage);

describe('openClientStorage (IndexedDB)', () => {
  const names = async () => (await indexedDB.databases()).map((database) => database.name);

  it('opens one database per user, named after them', async () => {
    await openClientStorage('alice');
    await openClientStorage('bob');
    expect((await names()).sort()).toEqual([databaseName('alice'), databaseName('bob')]);
    expect(databaseName('alice')).toBe('ott-chat-cache:alice');
  });

  it('wipe deletes the database itself, not just its rows', async () => {
    const storage = await openClientStorage('alice');
    await storage.chat.saveSyncCursor(1);
    await storage.wipe();
    expect(await names()).toEqual([]);
  });

  it('a write after wipe neither throws nor brings the database back', async () => {
    const storage = await openClientStorage('alice');
    await storage.wipe();
    await storage.chat.saveConversations([]);
    await storage.chat.saveSyncCursor(3);
    await storage.query.setItem('a', '1');
    expect(await names()).toEqual([]);
  });

  it("another tab's wipe is not blocked by this tab's open connection", async () => {
    const thisTab = await openClientStorage('alice');
    const otherTab = await openClientStorage('alice');
    await otherTab.wipe();
    expect(await names()).toEqual([]);
    expect(await thisTab.chat.load()).toEqual({ conversations: null, messages: {}, syncCursor: null });
  });

  it('close() releases the connection without deleting the database (QA-6)', async () => {
    const storage = await openClientStorage('alice');
    await storage.chat.saveSyncCursor(9);

    storage.close();

    expect(await names()).toEqual([databaseName('alice')]);
    const reopened = await openClientStorage('alice');
    expect((await reopened.chat.load()).syncCursor).toBe(9);
  });

  it('close() no longer blocks a delete of the same database, unlike an open connection with no handler', async () => {
    const storage = await openClientStorage('alice');
    storage.close();

    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(databaseName('alice'));
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error as Error);
      request.onblocked = () => reject(new Error('delete was blocked'));
    });

    expect(await names()).toEqual([]);
  });

  it('close() is safe to call twice, and after wipe()', async () => {
    const storage = await openClientStorage('alice');
    await storage.wipe();
    expect(() => storage.close()).not.toThrow();
    expect(() => storage.close()).not.toThrow();
  });
});

describe('openClientStorage falls back to memory, never throws', () => {
  it('when IndexedDB does not exist', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await expectWorkingMemoryStorage();
  });

  it('when opening throws', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new DOMException('refused', 'SecurityError');
      },
    });
    await expectWorkingMemoryStorage();
  });

  it('when the open request fails', async () => {
    // A newer version already on disk: the open request fails with VersionError.
    await new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName('alice'), 99);
      request.onsuccess = () => resolve(request.result.close());
      request.onerror = () => reject(request.error);
    });
    await expectWorkingMemoryStorage();
  });

  async function expectWorkingMemoryStorage() {
    const storage = await openClientStorage('alice');
    await storage.chat.saveSyncCursor(4);
    expect((await storage.chat.load()).syncCursor).toBe(4);
    await storage.wipe();
    expect((await storage.chat.load()).syncCursor).toBeNull();
  }
});
