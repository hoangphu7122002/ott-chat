import type { ChatCache, ChatSnapshot, ClientStorage } from '@web/shared/storage/clientStorage';
import { isFailedSend, parseFailedSends } from '@web/modules/chat/model/failed-send';
import type { ChatMessage, SentMessage } from '@web/modules/chat/model/types';
import { useConversationsStore } from './conversationsStore';
import { useMessagesStore } from './messagesStore';

/**
 * The stores and `ClientStorage` meet here, and only here (D-119, release #10 T2).
 *
 * Two directions:
 *
 * - **Hydrate**: the snapshot on disk is folded into the stores once, on
 *   start, so the list and the last messages paint before any request.
 * - **Write-through**: every change the stores see afterwards is saved back,
 *   debounced, so a burst (a history page, a socket storm) is one write.
 *
 * Hydration races the network and `GET /sync` (T3) and must not care who
 * wins: the cache is always the *older* truth, so it only ever fills gaps and
 * never overwrites what the network already put in a store. The stores keep
 * deciding nothing (ADR-007 §5) — messages still go through `mergeMessages`.
 */

/** Long enough to fold a history page and its acks into one write, short enough that a reload loses little. */
export const WRITE_THROUGH_DEBOUNCE_MS = 300;

/**
 * Folds a cached snapshot into the stores, without overwriting anything
 * fresher that is already there:
 *
 * - the conversation list only if none has arrived yet (`loaded` is false) —
 *   which is also what turns "Loading conversations…" off;
 * - messages through `mergeMessages`, skipping any id the store already
 *   holds, so a copy from the network (a retraction, a reaction) is kept;
 * - `nextBeforeSeq` only for a conversation the store has no entry for — an
 *   entry means a page already arrived and set its own cursor.
 */
export function hydrateStores(snapshot: ChatSnapshot): void {
  const conversations = useConversationsStore.getState();
  if (snapshot.conversations !== null && !conversations.loaded) {
    conversations.setConversations(snapshot.conversations);
  }

  const messages = useMessagesStore.getState();
  for (const [conversationId, cached] of Object.entries(snapshot.messages)) {
    const current = useMessagesStore.getState().byConversation[conversationId];
    const held = new Set(current?.messages.filter(isSent).map((message) => message.id) ?? []);
    const missing = cached.messages.filter((message) => !held.has(message.id));

    if (missing.length > 0) messages.mergeMessages(conversationId, missing);
    if (current === undefined) messages.setNextBeforeSeq(conversationId, cached.nextBeforeSeq);

    // BUG-013: a send that failed comes back **failed**, to wait for Retry. It goes
    // through `mergeMessages` like everything else, so a copy the server already
    // has (the ack was lost, not the request) wins and the failed one is dropped.
    const failed = parseFailedSends(cached.failed);
    if (failed.length > 0) messages.mergeMessages(conversationId, failed);
  }
}

/**
 * Saves what the stores hold into `chat` as it changes, at most once per
 * `debounceMs`. Only what changed is written: the list when its reference
 * changes, and each conversation whose entry did. Only `sent` messages and
 * failed sends are kept (`ClientStorage` says why); the adapter trims to the
 * newest N.
 *
 * Whatever the stores already hold when this starts is written too — the
 * network may have answered before the storage finished opening.
 *
 * Returns `stop`, which drops anything pending rather than flushing it: stop
 * means the user changed or signed out, and a late write could recreate a
 * database sign-out just deleted (T5).
 */
export function startWriteThrough(chat: ChatCache, debounceMs = WRITE_THROUGH_DEBOUNCE_MS): () => void {
  let conversationsDirty = useConversationsStore.getState().loaded;
  const dirtyConversationIds = new Set(Object.keys(useMessagesStore.getState().byConversation));
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    timer = null;

    const { conversations, loaded } = useConversationsStore.getState();
    // `reset()` leaves `[]` with `loaded: false` — "nothing known", which must
    // never be saved over a real list as "no conversations".
    if (conversationsDirty && loaded) ignoreFailure(chat.saveConversations(conversations));
    conversationsDirty = false;

    const { byConversation } = useMessagesStore.getState();
    for (const conversationId of dirtyConversationIds) {
      const entry = byConversation[conversationId];
      if (entry === undefined) continue;
      const failed = entry.messages.filter(isFailedSend);
      ignoreFailure(
        chat.saveMessages(conversationId, {
          messages: entry.messages.filter(isSent),
          nextBeforeSeq: entry.nextBeforeSeq,
          ...(failed.length === 0 ? {} : { failed }),
        }),
      );
    }
    dirtyConversationIds.clear();
  };

  const schedule = () => {
    if (!conversationsDirty && dirtyConversationIds.size === 0) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(flush, debounceMs);
  };

  const unsubscribeConversations = useConversationsStore.subscribe((next, previous) => {
    if (next.conversations === previous.conversations) return;
    conversationsDirty = true;
    schedule();
  });

  const unsubscribeMessages = useMessagesStore.subscribe((next, previous) => {
    for (const [conversationId, entry] of Object.entries(next.byConversation)) {
      if (entry !== previous.byConversation[conversationId]) dirtyConversationIds.add(conversationId);
    }
    schedule();
  });

  schedule();

  return () => {
    unsubscribeConversations();
    unsubscribeMessages();
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
}

/**
 * Hydrates the stores from `storage` and writes through to it — what the
 * storage provider runs once per opened storage. Resolves when hydration is
 * done (or has failed: a cache that cannot be read is an empty cache), with
 * the function that stops the write-through.
 *
 * `load()` is called before the write-through starts, so the snapshot is read
 * before anything this session writes can land on top of it.
 *
 * `signal` is the user changing while `load()` was in flight: an aborted
 * connect hydrates nothing and writes nothing, so one user's cache never
 * reaches the stores the next user is looking at.
 */
export async function connectStoresToStorage(
  storage: ClientStorage,
  { signal, debounceMs = WRITE_THROUGH_DEBOUNCE_MS }: { signal?: AbortSignal; debounceMs?: number } = {},
): Promise<() => void> {
  const loading = storage.chat.load();
  const stop = startWriteThrough(storage.chat, debounceMs);
  signal?.addEventListener('abort', stop, { once: true });

  let snapshot: ChatSnapshot | null = null;
  try {
    snapshot = await loading;
  } catch {
    // Nothing cached is the state before D-119; the network fills the stores as it always did.
  }
  if (signal?.aborted === true) return stop;
  if (snapshot !== null) hydrateStores(snapshot);
  return stop;
}

function isSent(message: ChatMessage): message is SentMessage {
  return message.status === 'sent';
}

/** The cache is best effort: a failed write costs the next reload its head start, never this session its data. */
function ignoreFailure(write: Promise<void>): void {
  write.catch(() => undefined);
}
