// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/shared/storage/resetClientState.test.ts
// Installs every IDB* global idb checks with instanceof; indexedDB itself is replaced per test.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberDto } from '@chat/contract/api/member';
import type { SentMessage } from '@web/modules/chat/model/types';
import { createMemoryClientStorage } from '@web/shared/storage/clientStorage';
import type { ClientStorage } from '@web/shared/storage/clientStorage';
import { databaseName, openClientStorage } from '@web/shared/storage/indexedDbStorage';
import { resetClientState } from '@web/shared/storage/resetClientState';
import { CACHE_OWNER_KEY, openOwnClientStorage } from '@web/shared/storage/staleCaches';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReadStateStore } from '@web/stores/readStateStore';

const conversation: ConversationDto = {
  id: 'c1',
  kind: 'group',
  name: "An's group",
  avatarUrl: null,
  ownerId: 'u1',
  createdAt: '2026-09-28T00:00:00.000Z',
  lastMessageAt: null,
  lastMessagePreview: null,
  lastMessageSenderId: null,
  lastMessageSenderDisplayName: null,
  unreadCount: 2,
  peerUserId: null,
  peerDisplayName: null,
};

const message: SentMessage = {
  status: 'sent',
  id: 'm1',
  conversationId: 'c1',
  senderId: 'u1',
  senderDisplayName: null,
  kind: 'text',
  body: 'only An should ever see this',
  clientMsgId: 'client-1',
  seq: 1,
  createdAt: '2026-09-28T00:00:00.000Z',
};

const member: MemberDto = {
  userId: 'u1',
  displayName: 'An',
  role: 'owner',
  joinedAtSeq: 0,
  lastReadSeq: 1,
  lastDeliveredSeq: 1,
};

/** What user An's session leaves behind in memory. */
function signedInAsAn(): QueryClient {
  useConversationsStore.getState().setConversations([conversation]);
  useMessagesStore.getState().mergeMessages('c1', [message]);
  useReadStateStore.getState().setMembers('c1', [member]);
  useAiResultsStore.getState().resolveTranslation({
    messageId: 'm1',
    targetLang: 'en',
    text: 'only An should ever see this translation',
    cached: false,
  });
  useAiResultsStore.getState().resolveSummary({
    conversationId: 'c1',
    fromSeq: 1,
    toSeq: 3,
    messageCount: 3,
    targetLang: 'vi',
    summary: 'Tóm tắt chỉ dành cho An',
    cached: false,
  });
  useAiResultsStore.getState().dismissUnreadBanner('c1');
  const queryClient = new QueryClient();
  queryClient.setQueryData(['profile', 'me'], { displayName: 'An' });
  return queryClient;
}

function expectNothingLeft(queryClient: QueryClient) {
  expect(useConversationsStore.getState().conversations).toEqual([]);
  // Not loaded: the next user's list screen says "Loading…", never "no conversations".
  expect(useConversationsStore.getState().loaded).toBe(false);
  expect(useMessagesStore.getState().byConversation).toEqual({});
  expect(useReadStateStore.getState().membersByConversation).toEqual({});
  expect(useAiResultsStore.getState().translationsByMessage).toEqual({});
  expect(useAiResultsStore.getState().summariesByConversation).toEqual({});
  expect(useAiResultsStore.getState().dismissedUnreadByConversation).toEqual({});
  expect(useAiResultsStore.getState().pendingConsent).toBeNull();
  expect(queryClient.getQueryCache().getAll()).toEqual([]);
}

const databaseNames = async () => (await indexedDB.databases()).map((database) => database.name);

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

describe('resetClientState (D-119, release #10 T5)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    // A fresh, empty IndexedDB per test; no jsdom, so the global is ours to set.
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('localStorage', memoryLocalStorage());
    useAiResultsStore.getState().reset();
    useConversationsStore.getState().reset();
    useMessagesStore.getState().reset();
    useReadStateStore.getState().reset();
  });

  it("after sign-out the stores no longer hold the previous user's conversation list (the bug before D-119)", async () => {
    const queryClient = signedInAsAn();
    expect(useConversationsStore.getState().conversations).toHaveLength(1);

    await resetClientState({ storage: null, queryClient, previousUserId: 'u1' });

    expectNothingLeft(queryClient);
  });

  it("wipes the user's storage", async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveConversations([conversation]);
    await storage.query.setItem('tanstack-query', '{}');
    const queryClient = signedInAsAn();

    await resetClientState({ storage, queryClient, previousUserId: 'u1' });

    expect((await storage.chat.load()).conversations).toBeNull();
    expect(await storage.query.getItem('tanstack-query')).toBeNull();
    expectNothingLeft(queryClient);
  });

  it('does not resolve until the wipe has finished', async () => {
    let finishWipe = () => {};
    let wiped = false;
    const storage: ClientStorage = {
      ...createMemoryClientStorage(),
      wipe: () =>
        new Promise<void>((resolve) => {
          finishWipe = () => {
            wiped = true;
            resolve();
          };
        }),
    };
    let resolved = false;
    const done = resetClientState({ storage, queryClient: signedInAsAn(), previousUserId: 'u1' }).then(() => {
      resolved = true;
    });

    await Promise.resolve();
    expect(resolved).toBe(false);

    finishWipe();
    await done;
    expect(wiped).toBe(true);
  });

  it('resets memory even when the wipe fails, and still reports the failure', async () => {
    const storage: ClientStorage = {
      ...createMemoryClientStorage(),
      wipe: () => Promise.reject(new Error('blocked')),
    };
    const queryClient = signedInAsAn();

    await expect(resetClientState({ storage, queryClient, previousUserId: 'u1' })).rejects.toThrow('blocked');

    expectNothingLeft(queryClient);
  });

  it("sign-out with no storage object still deletes that user's database by name (T5b)", async () => {
    // Opened by T2 but never handed over: still opening at sign-out, or past its deadline.
    const opened = await openClientStorage('u1');
    await opened.chat.saveConversations([conversation]);
    await openClientStorage('u2');
    expect(await databaseNames()).toContain(databaseName('u1'));

    await resetClientState({ storage: null, queryClient: signedInAsAn(), previousUserId: 'u1' });

    // Only the ending user's database goes; another user's on this browser is not ours to delete.
    expect(await databaseNames()).toEqual([databaseName('u2')]);
  });

  it('with the storage object, its wipe and the delete by name together leave no database', async () => {
    const storage = await openClientStorage('u1');
    await storage.chat.saveSyncCursor(7);

    await resetClientState({ storage, queryClient: signedInAsAn(), previousUserId: 'u1' });

    expect(await databaseNames()).toEqual([]);
  });

  it('where IndexedDB does not exist, sign-out still resets memory', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const queryClient = signedInAsAn();

    await resetClientState({ storage: null, queryClient, previousUserId: 'u1' });

    expectNothingLeft(queryClient);
  });

  it('sign-out removes the cache-owner marker that names the signed-out user (Q-4)', async () => {
    await openOwnClientStorage('u1');
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBe('u1');

    await resetClientState({ storage: null, queryClient: signedInAsAn(), previousUserId: 'u1' });

    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();
  });

  it("never removes a marker that names another user: it is how Q-2's fallback finds their database", async () => {
    localStorage.setItem(CACHE_OWNER_KEY, 'u2');

    await resetClientState({ storage: null, queryClient: signedInAsAn(), previousUserId: 'u1' });

    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBe('u2');
  });

  it('keeps the marker when the database could not be deleted, so the next sign-in can retry (Q-2)', async () => {
    localStorage.setItem(CACHE_OWNER_KEY, 'u1');
    const storage: ClientStorage = {
      ...createMemoryClientStorage(),
      wipe: () => Promise.reject(new Error('blocked')),
    };

    await expect(
      resetClientState({ storage, queryClient: signedInAsAn(), previousUserId: 'u1' }),
    ).rejects.toThrow('blocked');

    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBe('u1');
  });

  describe('QA-6: the delete-by-name fallback runs even when storage.wipe() throws', () => {
    it("a wipe that rejects does not skip deleting the user's database by name", async () => {
      // `storage` really did open a real database — its `wipe()` just failed
      // (a transient error), the exact case this fallback exists for.
      const real = await openClientStorage('u1');
      await real.chat.saveSyncCursor(1);
      const storage: ClientStorage = { ...real, wipe: () => Promise.reject(new Error('transient')) };

      await expect(
        resetClientState({ storage, queryClient: signedInAsAn(), previousUserId: 'u1' }),
      ).rejects.toThrow('transient');

      // Before the fix, `deleteDatabaseOf` was never reached once `wipe()`
      // threw, and the database survived sign-out.
      expect(await databaseNames()).not.toContain(databaseName('u1'));
    });

    it('a wipe that rejects and a delete that also fails still resets memory, and reports the wipe failure', async () => {
      vi.stubGlobal('indexedDB', undefined);
      const storage: ClientStorage = {
        ...createMemoryClientStorage(),
        wipe: () => Promise.reject(new Error('wipe failed')),
      };
      const queryClient = signedInAsAn();

      await expect(resetClientState({ storage, queryClient, previousUserId: 'u1' })).rejects.toThrow(
        'wipe failed',
      );

      expectNothingLeft(queryClient);
    });

    it('does not mark the cache owner forgotten unless both the wipe and the delete succeeded', async () => {
      localStorage.setItem(CACHE_OWNER_KEY, 'u1');
      const storage: ClientStorage = {
        ...createMemoryClientStorage(),
        wipe: () => Promise.reject(new Error('blocked')),
      };

      await expect(
        resetClientState({ storage, queryClient: signedInAsAn(), previousUserId: 'u1' }),
      ).rejects.toThrow();

      expect(localStorage.getItem(CACHE_OWNER_KEY)).toBe('u1');
    });
  });

  describe('QA-6: a blocked or slow deleteDatabase does not hang forever', () => {
    it('a second open connection to the same database is closed by `blocking`, so the delete finishes quickly', async () => {
      const storage = await openClientStorage('u1');
      // A second connection to the same database, exactly like the leak this
      // release closes at the source (`openStorageForUser`, `ClientStorageProvider`):
      // opened through the same path, so it too closes itself on `blocked`.
      await openClientStorage('u1');

      await resetClientState({ storage, queryClient: signedInAsAn(), previousUserId: 'u1' });

      expect(await databaseNames()).toEqual([]);
    });

    it('a connection that never closes on `blocked` still lets sign-out finish, bounded by the local timeout', async () => {
      // A raw connection with no `blocking` handler at all — the one case
      // nothing in this codebase can reach into and close.
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(databaseName('u1'));
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error as Error);
      });
      const storage = createMemoryClientStorage();

      const start = Date.now();
      // The connection above has no `blocking` handler, so the delete really
      // is stuck; `resetClientState` still settles — rejecting, since neither
      // step actually confirmed the database gone — bounded by DELETE_TIMEOUT_MS.
      await expect(
        resetClientState({ storage, queryClient: signedInAsAn(), previousUserId: 'u1' }),
      ).rejects.toThrow('timed out');
      // Bounded: sign-out must not wait for a browser that never answers.
      expect(Date.now() - start).toBeLessThan(6_000);
    }, 10_000);
  });
});
