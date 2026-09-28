import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ConversationDto } from '@chat/contract/api/conversation';
import {
  createMemoryClientStorage,
  trimForCache,
  type CachedConversationMessages,
  type ClientStorage,
} from './clientStorage';

/**
 * `ClientStorage` over IndexedDB (D-119) — release #10, T1.
 *
 * One database per user, named after them, so isolation is the browser's
 * doing rather than a filter every reader must remember: user B's session
 * never opens user A's database, and `wipe()` deletes the whole thing instead
 * of clearing rows.
 */
export const databaseName = (userId: string): string => `ott-chat-cache:${userId}`;

/**
 * Bump when a store's shape changes, and migrate in `upgrade`. A cache can
 * always be dropped instead: everything in it is one request away.
 */
const VERSION = 1;

const CONVERSATIONS_KEY = 'list';
const SYNC_CURSOR_KEY = 'syncCursor';

interface CacheSchema extends DBSchema {
  /**
   * The list as one record, not a row per conversation: the order is the
   * server's, `saveConversations` always replaces it whole, and a missing
   * record is how "never saved" (`null`) differs from "saved, empty" (`[]`).
   */
  conversations: { key: typeof CONVERSATIONS_KEY; value: readonly ConversationDto[] };
  /** Keyed by `conversationId`, already trimmed. */
  messages: { key: string; value: CachedConversationMessages };
  meta: { key: typeof SYNC_CURSOR_KEY; value: number };
  /** TanStack Query's persisted client, as the strings its persister hands over. */
  query: { key: string; value: string };
}

/**
 * Never throws. Where IndexedDB is missing or refuses to open (some private
 * windows, a blocked origin), the user gets the in-memory storage — the app
 * as it was before D-119, not a broken one.
 */
export async function openClientStorage(userId: string): Promise<ClientStorage> {
  try {
    if (typeof indexedDB === 'undefined') return createMemoryClientStorage();
    return await openIndexedDbStorage(userId);
  } catch {
    return createMemoryClientStorage();
  }
}

async function openIndexedDbStorage(userId: string): Promise<ClientStorage> {
  const name = databaseName(userId);
  // Once closed — by `wipe`, by another tab deleting this database, or by the
  // browser — every call becomes a no-op and `load` answers "nothing cached".
  // A write-through that lands after sign-out must not throw, and must not
  // recreate what sign-out deleted.
  let db: IDBPDatabase<CacheSchema> | null = await openDB<CacheSchema>(name, VERSION, {
    upgrade(database) {
      database.createObjectStore('conversations');
      database.createObjectStore('messages');
      database.createObjectStore('meta');
      database.createObjectStore('query');
    },
    // Another tab is deleting or upgrading this database: let go, or it waits on us.
    blocking() {
      close();
    },
    terminated() {
      db = null;
    },
  });

  function close(): void {
    db?.close();
    db = null;
  }

  return {
    chat: {
      load: async () => {
        if (!db) return { conversations: null, messages: {}, syncCursor: null };
        const tx = db.transaction(['conversations', 'messages', 'meta'], 'readonly');
        const [conversations, ids, values, syncCursor] = await Promise.all([
          tx.objectStore('conversations').get(CONVERSATIONS_KEY),
          tx.objectStore('messages').getAllKeys(),
          tx.objectStore('messages').getAll(),
          tx.objectStore('meta').get(SYNC_CURSOR_KEY),
          tx.done,
        ]);
        // getAllKeys and getAll walk the same store in the same key order.
        const messages = Object.fromEntries(
          ids.map((id, i) => [id, values[i] as CachedConversationMessages]),
        );
        return { conversations: conversations ?? null, messages, syncCursor: syncCursor ?? null };
      },
      saveConversations: async (conversations) => {
        await db?.put('conversations', conversations, CONVERSATIONS_KEY);
      },
      saveMessages: async (conversationId, value) => {
        await db?.put('messages', trimForCache(value), conversationId);
      },
      dropConversation: async (conversationId) => {
        if (!db) return;
        // One transaction: the list and the messages go together or not at all.
        const tx = db.transaction(['conversations', 'messages'], 'readwrite');
        const list = await tx.objectStore('conversations').get(CONVERSATIONS_KEY);
        await Promise.all([
          list &&
            tx.objectStore('conversations').put(
              list.filter((conversation) => conversation.id !== conversationId),
              CONVERSATIONS_KEY,
            ),
          tx.objectStore('messages').delete(conversationId),
          tx.done,
        ]);
      },
      saveSyncCursor: async (nextSince) => {
        await db?.put('meta', nextSince, SYNC_CURSOR_KEY);
      },
    },
    query: {
      getItem: async (key) => (db ? ((await db.get('query', key)) ?? null) : null),
      setItem: async (key, value) => {
        await db?.put('query', value, key);
      },
      removeItem: async (key) => {
        await db?.delete('query', key);
      },
    },
    wipe: async () => {
      // Close first: deleteDatabase waits for every open connection, this one included.
      close();
      await deleteDB(name);
    },
    close,
  };
}
