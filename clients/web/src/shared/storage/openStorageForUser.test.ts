// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/shared/storage/openStorageForUser.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { createMemoryClientStorage } from './clientStorage';
import type { ChatSnapshot, ClientStorage } from './clientStorage';
import { OPEN_STORAGE_DEADLINE_MS, openStorageForUser } from './openStorageForUser';
import type { OpenClientStorage } from './openStorageForUser';

const cachedList: ConversationDto[] = [
  {
    id: 'c1',
    kind: 'group',
    name: 'c1',
    avatarUrl: null,
    ownerId: 'u1',
    createdAt: '2026-09-28T00:00:00.000Z',
    lastMessageAt: null,
    lastMessagePreview: null,
    lastMessageSenderId: null,
    lastMessageSenderDisplayName: null,
    unreadCount: 0,
    peerUserId: null,
    peerDisplayName: null,
  },
];

let controller: AbortController;

function start(open: OpenClientStorage) {
  const onReady = vi.fn<(storage: ClientStorage | null) => void>();
  openStorageForUser('u1', { open, onReady, signal: controller.signal });
  return onReady;
}

beforeEach(() => {
  vi.useFakeTimers();
  controller = new AbortController();
  useConversationsStore.getState().reset();
  useMessagesStore.getState().reset();
});

afterEach(() => {
  controller.abort();
  vi.useRealTimers();
});

describe('openStorageForUser (D-119) — the app always renders', () => {
  it('renders with the hydrated storage as soon as it is ready, before the deadline', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveConversations(cachedList);

    const onReady = start(async () => storage);
    await vi.advanceTimersByTimeAsync(0);

    expect(onReady.mock.calls).toEqual([[storage]]);
    expect(useConversationsStore.getState().conversations).toEqual(cachedList);
    await vi.advanceTimersByTimeAsync(OPEN_STORAGE_DEADLINE_MS);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('renders with nothing cached at the deadline when the opener never resolves', async () => {
    const onReady = start(() => new Promise<ClientStorage>(() => undefined));

    await vi.advanceTimersByTimeAsync(OPEN_STORAGE_DEADLINE_MS - 1);
    expect(onReady).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onReady.mock.calls).toEqual([[null]]);
  });

  it('provides the storage when it opens late, and the late hydrate still fills the stores', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveConversations(cachedList);
    let resolve: (value: ClientStorage) => void = () => undefined;

    const onReady = start(() => new Promise<ClientStorage>((r) => (resolve = r)));
    await vi.advanceTimersByTimeAsync(OPEN_STORAGE_DEADLINE_MS);
    resolve(storage);
    await vi.advanceTimersByTimeAsync(0);

    expect(onReady.mock.calls).toEqual([[null], [storage]]);
    expect(useConversationsStore.getState().conversations).toEqual(cachedList);
  });

  it('renders with a memory storage when the opener rejects', async () => {
    const onReady = start(() => Promise.reject(new Error('refused')));
    await vi.advanceTimersByTimeAsync(0);

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0]?.[0]).not.toBeNull();
  });

  it('renders with a memory storage when the opener throws synchronously', async () => {
    const onReady = start(() => {
      throw new Error('no indexedDB');
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0]?.[0]).not.toBeNull();
  });

  it('renders with the opened storage when its load rejects', async () => {
    const storage = createMemoryClientStorage();
    vi.spyOn(storage.chat, 'load').mockRejectedValue(new Error('corrupt'));

    const onReady = start(async () => storage);
    await vi.advanceTimersByTimeAsync(0);

    expect(onReady.mock.calls).toEqual([[storage]]);
  });

  it('renders with the opened storage when hydration itself throws', async () => {
    const storage = createMemoryClientStorage();
    // A snapshot no hydrate can read — what a half-migrated database could hand back.
    const broken = { conversations: null, messages: null, syncCursor: null } as unknown as ChatSnapshot;
    vi.spyOn(storage.chat, 'load').mockResolvedValue(broken);

    const onReady = start(async () => storage);
    await vi.advanceTimersByTimeAsync(0);

    expect(onReady.mock.calls).toEqual([[storage]]);
  });

  it('calls nothing after the user changed', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveConversations(cachedList);
    let resolve: (value: ClientStorage) => void = () => undefined;

    const onReady = start(() => new Promise<ClientStorage>((r) => (resolve = r)));
    controller.abort();
    resolve(storage);
    await vi.advanceTimersByTimeAsync(OPEN_STORAGE_DEADLINE_MS);

    expect(onReady).not.toHaveBeenCalled();
    expect(useConversationsStore.getState().loaded).toBe(false);
  });

  it(
    'closes a storage that finishes opening after the user already changed (QA-6) — ' +
      'otherwise nobody ever holds it, and its connection leaks open',
    async () => {
      const storage = createMemoryClientStorage();
      const close = vi.spyOn(storage, 'close');
      let resolve: (value: ClientStorage) => void = () => undefined;

      start(() => new Promise<ClientStorage>((r) => (resolve = r)));
      // Let `open` actually be called (and `resolve` be bound to its promise)
      // before the user changes — otherwise `abort` races a call that has not
      // captured `resolve` yet, and this test would prove nothing.
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      resolve(storage);
      await vi.advanceTimersByTimeAsync(0);

      expect(close).toHaveBeenCalledTimes(1);
    },
  );

  it('never closes the storage it actually delivers', async () => {
    const storage = createMemoryClientStorage();
    const close = vi.spyOn(storage, 'close');

    start(async () => storage);
    await vi.advanceTimersByTimeAsync(0);

    expect(close).not.toHaveBeenCalled();
  });
});
