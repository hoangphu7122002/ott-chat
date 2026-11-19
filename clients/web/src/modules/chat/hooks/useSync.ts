import { useEffect, useMemo } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { useClientStorage } from '@web/shared/storage';
import type { CachedConversationMessages, ClientStorage } from '@web/shared/storage';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { merge } from '@web/modules/chat/model/merge';
import {
  conversationsToDrop,
  foldSyncPage,
  seedCursor,
  shouldFetchNextPage,
} from '@web/modules/chat/model/sync';
import type { ChatMessage, SentMessage } from '@web/modules/chat/model/types';
import { createChatService } from '@web/modules/chat/services';
import type { ChatService } from '@web/modules/chat/services';
import { noteStoredMessages } from './deliveryAck';
import { onChatReconnect } from './useChatSocket';

const SYNC_PAGE_SIZE = 100;

export interface SyncRunner {
  /**
   * Asks for a sync. Never two at once: a request while one is running is
   * remembered and runs once more when it finishes (so a reconnect halfway
   * through a sync is not lost), however many requests arrived meanwhile.
   * Resolves once the running sync, and that one rerun, are done.
   */
  request(): Promise<void>;
  /**
   * No further syncs start, and one already running writes nothing more.
   * Sign-out, where a late page must not land in the next user's stores.
   */
  stop(): void;
}

/**
 * Delta sync (FR-9.3, D-19, D-119), the I/O half; the rules are in
 * `model/sync.ts`. Outside React so a plain test can drive it.
 *
 * **The cursor.** `nextSince` from the last page is saved, and the cursor
 * moves **only** from that, never from a `seq` seen on the socket or a
 * history page. Those only say a message arrived. They say nothing about a
 * *change* (a retraction, a reaction) with a lower mark that has not reached
 * the client yet.
 *
 * **The first sync on a device** (no saved cursor) starts at the highest
 * `seq` held, in the cache snapshot or in `messagesStore`. When neither holds
 * anything, this run does nothing. Syncing from 0 would page through the
 * user's whole history across every conversation, which is the refetch D-119
 * exists to avoid, and there is nothing held to bring up to date anyway. The
 * next trigger (reconnect, `online`, the tab coming back) seeds from whatever
 * a screen has loaded by then. A seed is not saved as the cursor. The first
 * page's `nextSince` is, which equals the seed when nothing changed.
 */
export function createSyncRunner(storage: ClientStorage, chatService: ChatService): SyncRunner {
  let current: Promise<void> | null = null;
  let again = false;
  let stopped = false;

  const cycle = async (): Promise<void> => {
    do {
      again = false;
      try {
        await syncOnce(storage, chatService, () => stopped);
      } catch {
        // A failed sync leaves the cursor where it was; the next trigger retries.
      }
    } while (again && !stopped);
    current = null;
  };

  return {
    request: () => {
      if (stopped) return Promise.resolve();
      if (current) {
        again = true;
        return current;
      }
      current = cycle();
      return current;
    },
    stop: () => {
      stopped = true;
    },
  };
}

async function syncOnce(
  storage: ClientStorage,
  chatService: ChatService,
  isStopped: () => boolean,
): Promise<void> {
  const snapshot = await storage.chat.load();
  if (isStopped()) return;
  const held = useMessagesStore.getState().byConversation;

  let since =
    snapshot.syncCursor ??
    seedCursor([
      ...Object.values(snapshot.messages).map((cached) => cached.messages),
      ...Object.values(held).map((entry) => entry.messages),
    ]);
  if (since === null) return;

  for (;;) {
    const result = await chatService.sync(since, SYNC_PAGE_SIZE);
    if (!result.ok || isStopped()) return;
    const page = result.value;

    const updates = foldSyncPage(page);
    for (const [conversationId, messages] of Object.entries(updates)) {
      const hadEntry = conversationId in useMessagesStore.getState().byConversation;
      useMessagesStore.getState().mergeMessages(conversationId, messages);
      // FR-3.7, D-165: they are stored on this device now — the offline half of "delivered".
      noteStoredMessages(conversationId, messages);
      if (!hadEntry) {
        // Only these messages are here, so older history exists. Without this, EMPTY's
        // `null` would claim the history is complete until the conversation is opened.
        const oldest = firstSentSeq(useMessagesStore.getState().byConversation[conversationId]?.messages);
        useMessagesStore.getState().setNextBeforeSeq(conversationId, oldest);
      }
      await storage.chat.saveMessages(
        conversationId,
        cacheEntry(snapshot.messages[conversationId], conversationId),
      );
    }

    // Saved only after this page's messages are, so the cursor never runs
    // ahead of what the cache holds, even if the tab closes right here.
    await storage.chat.saveSyncCursor(page.nextSince);
    if (!shouldFetchNextPage(since, page)) break;
    since = page.nextSince;
  }

  if (isStopped()) return;
  await dropConversationsNoLongerListed(
    storage,
    chatService,
    snapshot.conversations,
    snapshot.messages,
    isStopped,
  );
}

/**
 * The cache entry for a conversation a page just touched: the store's copy
 * merged with whatever was cached. If hydration has not reached the store
 * yet, the store holds only the synced messages, and those alone must not
 * replace the cache.
 */
function cacheEntry(
  cached: CachedConversationMessages | undefined,
  conversationId: string,
): CachedConversationMessages {
  const inStore = useMessagesStore.getState().byConversation[conversationId];
  const messages = merge(cached?.messages ?? [], inStore?.messages ?? []).filter(
    (message): message is SentMessage => message.status === 'sent',
  );
  return { messages, nextBeforeSeq: inStore?.nextBeforeSeq ?? cached?.nextBeforeSeq ?? null };
}

/** `merge` sorts sent messages first, by `seq`, so the first sent one is the oldest. */
function firstSentSeq(messages: readonly ChatMessage[] | undefined): number | null {
  const oldest = messages?.find((message) => message.status === 'sent');
  return oldest?.status === 'sent' ? oldest.seq : null;
}

/**
 * Removed from a group, or left, while away (release #10 §2.3): the list is
 * refreshed once, and whatever the client holds for a conversation missing
 * from it goes, from the store and from the cache.
 */
async function dropConversationsNoLongerListed(
  storage: ClientStorage,
  chatService: ChatService,
  cachedConversations: readonly { id: string }[] | null,
  cachedMessages: Readonly<Record<string, CachedConversationMessages>>,
  isStopped: () => boolean,
): Promise<void> {
  const result = await chatService.listConversations();
  if (!result.ok || isStopped()) return;
  useConversationsStore.getState().setConversations(result.value);

  const heldIds = [
    ...(cachedConversations ?? []).map((conversation) => conversation.id),
    ...Object.keys(cachedMessages),
    ...Object.keys(useMessagesStore.getState().byConversation),
  ];
  for (const conversationId of conversationsToDrop(heldIds, result.value)) {
    // Store first: a write-through flushing after this sees nothing to re-save.
    useMessagesStore.getState().drop(conversationId);
    await storage.chat.dropConversation(conversationId);
  }
}

/**
 * Subscribers told when something outside this hook needs a sync — a
 * reaction call that failed may have been applied with only its response
 * lost (Q-9 case 3), and a sync is how the client finds out. The same shape
 * as `onChatReconnect`: the caller asks, the mounted `useSync` runs it
 * through its one runner, so it still never runs two syncs at once.
 */
type SyncRequestListener = () => void;
const syncRequestListeners = new Set<SyncRequestListener>();

/** Asks the mounted `useSync` for a sync. A no-op when none is mounted (no storage, signed out). */
export function requestSync(): void {
  for (const listener of syncRequestListeners) listener();
}

/**
 * Keeps the signed-in user's cache current (FR-9.3, D-119). Mount it once, in
 * the signed-in shell. It does nothing while `useClientStorage()` is `null`:
 * with nothing cached there is nothing to bring up to date, and the app works
 * as it did before D-119.
 *
 * Syncs when the storage becomes available, when the socket reconnects, when
 * the browser comes back `online`, when the tab becomes visible again, and
 * when `requestSync()` asks.
 */
export function useSync(): void {
  const storage = useClientStorage();
  const auth = useAuthContext();
  const userId = auth.status === 'signedIn' ? auth.user.id : null;
  // Not `useChatService()`: that throws outside a signed-in screen, and the
  // shell renders for a moment during sign-out.
  const chatService = useMemo(() => (userId ? createChatService(userId) : null), [userId]);

  useEffect(() => {
    if (!storage || !chatService) return;

    const runner = createSyncRunner(storage, chatService);
    const sync = () => {
      void runner.request();
    };
    const syncIfVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };

    sync();
    const unsubscribeReconnect = onChatReconnect(sync);
    syncRequestListeners.add(sync);
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', syncIfVisible);

    return () => {
      runner.stop();
      unsubscribeReconnect();
      syncRequestListeners.delete(sync);
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', syncIfVisible);
    };
  }, [storage, chatService]);
}
