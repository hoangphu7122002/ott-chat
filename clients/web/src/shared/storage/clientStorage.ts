import type { ConversationDto } from '@chat/contract/api/conversation';
import { isFailedSend } from '@web/modules/chat/model/failed-send';
import type { FailedSendMessage, SentMessage } from '@web/modules/chat/model/types';

/**
 * What the browser keeps between visits (D-119) — release #10, T0.
 *
 * Everything the client has fetched used to live only in memory, so every
 * reload, new tab or reopened browser started from nothing and showed
 * "Loading…" until the network answered. This is the one place that survives
 * that: the stores hydrate from it on start, write through to it as data
 * arrives, and `GET /sync` (FR-9.3) brings it up to date instead of a refetch.
 *
 * One storage **per user**, never shared: two people on one browser must never
 * see each other's messages, and sign-out deletes the signed-out user's copy
 * outright (`wipe`) rather than trusting every reader to filter by user.
 *
 * Only `sent` messages are kept, plus the sends that **failed** (BUG-013). A
 * `sending` copy has no `seq` and belongs to this tab's in-flight request;
 * persisting it would resurrect a send nobody is retrying. A failed one is
 * waiting for the person to tap Retry, so it must still be there after a reload,
 * and still failed.
 */
export interface ClientStorage {
  readonly chat: ChatCache;
  /** Backing store for TanStack Query's persister (profile, contacts, statistics). */
  readonly query: AsyncKeyValue;
  /** Deletes everything this user's storage holds. Sign-out calls it. */
  wipe(): Promise<void>;
  /**
   * Releases this storage's connection without deleting anything (QA-6,
   * D-119 §19). Idempotent, and safe after `wipe()` has already closed it.
   * `openStorageForUser` calls this on a storage that finished opening after
   * its caller stopped wanting it, so an abandoned `ClientStorage` never
   * leaves a live IndexedDB connection nobody holds a reference to any more.
   */
  close(): void;
}

/** What `ClientStorage.chat` hands back on start — a snapshot, not a live view. */
export interface ChatSnapshot {
  readonly conversations: readonly ConversationDto[] | null;
  readonly messages: Readonly<Record<string, CachedConversationMessages>>;
  /** `nextSince` from the last `GET /sync` that completed; `null` before the first one. */
  readonly syncCursor: number | null;
}

export interface CachedConversationMessages {
  /** Newest last, at most `MAX_CACHED_MESSAGES_PER_CONVERSATION`, all `status: 'sent'`. */
  readonly messages: readonly SentMessage[];
  /** The cursor for the page *before* the oldest cached message; `null` when history is complete. */
  readonly nextBeforeSeq: number | null;
  /** BUG-013: sends that failed and may be retried; absent when there are none (and in older records). */
  readonly failed?: readonly FailedSendMessage[];
}

export interface ChatCache {
  load(): Promise<ChatSnapshot>;
  saveConversations(conversations: readonly ConversationDto[]): Promise<void>;
  /** Replaces what is cached for one conversation. The adapter trims to the newest N. */
  saveMessages(conversationId: string, value: CachedConversationMessages): Promise<void>;
  /** A conversation the user is no longer in (removed, left): its messages must not outlive it. */
  dropConversation(conversationId: string): Promise<void>;
  saveSyncCursor(nextSince: number): Promise<void>;
}

/** The shape TanStack's async-storage persister takes. */
export interface AsyncKeyValue {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * Per conversation. Enough to fill a screen and scroll a little without the
 * network; anything older is one `?before=` page away, exactly as before.
 */
export const MAX_CACHED_MESSAGES_PER_CONVERSATION = 200;

/** Trims to the newest `MAX_CACHED_MESSAGES_PER_CONVERSATION` and fixes `nextBeforeSeq` to match. */
export function trimForCache(value: CachedConversationMessages): CachedConversationMessages {
  const sent = value.messages.filter((message) => message.status === 'sent');
  const failed = (value.failed ?? []).filter(isFailedSend);
  const kept = failed.length === 0 ? {} : { failed };
  if (sent.length <= MAX_CACHED_MESSAGES_PER_CONVERSATION) {
    return { messages: sent, nextBeforeSeq: value.nextBeforeSeq, ...kept };
  }
  const newest = sent.slice(-MAX_CACHED_MESSAGES_PER_CONVERSATION);
  // Something older than what is kept exists, so history is not complete any more.
  return { messages: newest, nextBeforeSeq: newest[0]?.seq ?? value.nextBeforeSeq, ...kept };
}

/**
 * The in-memory implementation: what tests use, and the fallback where
 * IndexedDB is unavailable (a private window can refuse it). It forgets on
 * reload, which is exactly the behaviour before D-119 — a degraded mode, not
 * a broken one.
 */
export function createMemoryClientStorage(): ClientStorage {
  let conversations: readonly ConversationDto[] | null = null;
  let messages: Record<string, CachedConversationMessages> = {};
  let syncCursor: number | null = null;
  let kv = new Map<string, string>();

  return {
    chat: {
      load: async () => ({ conversations, messages: { ...messages }, syncCursor }),
      saveConversations: async (value) => {
        conversations = value;
      },
      saveMessages: async (conversationId, value) => {
        messages = { ...messages, [conversationId]: trimForCache(value) };
      },
      dropConversation: async (conversationId) => {
        messages = Object.fromEntries(Object.entries(messages).filter(([id]) => id !== conversationId));
        conversations = conversations?.filter((conversation) => conversation.id !== conversationId) ?? null;
      },
      saveSyncCursor: async (nextSince) => {
        syncCursor = nextSince;
      },
    },
    query: {
      getItem: async (key) => kv.get(key) ?? null,
      setItem: async (key, value) => {
        kv.set(key, value);
      },
      removeItem: async (key) => {
        kv.delete(key);
      },
    },
    wipe: async () => {
      conversations = null;
      messages = {};
      syncCursor = null;
      kv = new Map();
    },
    // Nothing to release: there is no connection behind this one.
    close: () => {},
  };
}
