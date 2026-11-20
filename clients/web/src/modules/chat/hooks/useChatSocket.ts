import { useEffect } from 'react';
import { getConfig } from '@web/configs';
import { createTokenStorage, useAuthContext } from '@web/modules/auth';
import { isNativeApp } from '@web/shared/platform';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useConnectionStore } from '@web/stores/connectionStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReadStateStore } from '@web/stores/readStateStore';
import { hasCaughtUpOnBackfill, highestKnownSeq } from '@web/modules/chat/model/backfill';
import { pollPatch } from '@web/modules/chat/model/poll';
import { reactionPatch } from '@web/modules/chat/model/reactions';
import type { SentMessage } from '@web/modules/chat/model/types';
import { createChatSocket, resolveWsUrl } from '@web/modules/chat/services/chatSocket';
import type { ChatSocket } from '@web/modules/chat/services/chatSocket';
import type { ChatService } from '@web/modules/chat/services/chatService';
import { createSharedConnection } from '@web/modules/chat/services/sharedConnection';
import type { Connectable } from '@web/modules/chat/services/sharedConnection';
import type { ClientFrame, SocketFrame } from '@chat/contract/api/socket';
import { createConversationRefresher } from './conversationRefresh';
import { createDeliveryAcker, setActiveDeliveryAcker } from './deliveryAck';
import { applyPushedMessage } from './livePush';
import { useChatService } from './useChatService';

const BACKFILL_PAGE_SIZE = 50;

/**
 * The one connection for the session, shared by every `useChatSocket` caller.
 * Module scope for the same reason `activeSocket` is: it is not React state,
 * and no render should ever be able to create a second one.
 */
const sharedConnection = createSharedConnection<Connectable>();

/**
 * The one live socket instance for the signed-in session (see `useChatSocket`
 * below — one connection per session, D-110). Held at module scope, not in a
 * store, so a later hook can send a frame over it without editing this file:
 * release #7's T6 (typing, D-11) is the first caller `sendChatFrame` exists
 * for, and it only needs to import this function, not touch `useChatSocket`.
 * `null` whenever nothing is connected (signed out, or the effect below has
 * not run yet).
 */
let activeSocket: ChatSocket | null = null;

/**
 * Sends a frame straight over the live socket, if there is one — a no-op
 * otherwise (see `ChatSocket.send`'s doc comment for why that is the right
 * behaviour for this class of frame). T6 (typing) is the first caller this
 * exists for; T3 (reactions) sends nothing over the socket itself — a tap
 * goes through `chatService`'s HTTP call, and the *other* side's reaction
 * arrives back as a `ReactionFrame`, handled below.
 */
export function sendChatFrame(frame: SocketFrame | ClientFrame): void {
  activeSocket?.send(frame);
}

/**
 * Subscribers for frames this module does not itself apply to a store.
 *
 * `message` and `reaction` belong in `messagesStore` — they are the system of
 * record's shadow, and every reader wants the same answer. `typing` (T6) does
 * not: it is deliberately **never stored** (D-11), so it goes straight to
 * whichever component is looking at that conversation right now and expires
 * there. A store would be a place for it to survive a reload, which is the
 * one thing a typing indicator must not do.
 *
 * Returns its own unsubscribe, so a component that unmounts stops listening
 * without this module knowing anything about React.
 */
type FrameListener = (frame: SocketFrame) => void;
const frameListeners = new Set<FrameListener>();

export function onChatFrame(listener: FrameListener): () => void {
  frameListeners.add(listener);
  return () => {
    frameListeners.delete(listener);
  };
}

/**
 * Subscribers told of each live `message` frame (D-190: the background notifier). A frame
 * only ever arrives here from the socket — never from history, sync or backfill — which is
 * exactly the "live events only" guarantee an OS notification needs.
 */
type PushedMessageListener = (message: SentMessage) => void;
const pushedMessageListeners = new Set<PushedMessageListener>();

export function onPushedMessage(listener: PushedMessageListener): () => void {
  pushedMessageListeners.add(listener);
  return () => {
    pushedMessageListeners.delete(listener);
  };
}

/**
 * Subscribers told when the socket comes back after a drop (release #10 T3:
 * delta sync, D-119, is one) — the same shape as `onChatFrame`, so a hook
 * that needs to know about a reconnect subscribes instead of editing this one.
 */
type ReconnectListener = () => void;
const reconnectListeners = new Set<ReconnectListener>();

export function onChatReconnect(listener: ReconnectListener): () => void {
  reconnectListeners.add(listener);
  return () => {
    reconnectListeners.delete(listener);
  };
}

/**
 * Paginates backwards from the newest message until it reaches one the
 * client already had, or runs out of history — not just one page of it.
 * `getMessages(id, null, limit)` only ever returns the newest `limit`
 * messages (never an offset, FR-3.2), so stopping after a single page would
 * leave a silent gap for any conversation that missed more than a page while
 * the socket was down — exactly the "trust the gap is empty" outcome FR-3.6
 * exists to rule out.
 */
async function backfillConversation(chatService: ChatService, conversationId: string): Promise<void> {
  const alreadyKnownSeq = highestKnownSeq(
    useMessagesStore.getState().byConversation[conversationId]?.messages ?? [],
  );

  let cursor: number | null = null;
  for (;;) {
    const result = await chatService.getMessages(conversationId, cursor, BACKFILL_PAGE_SIZE);
    if (!result.ok) return;

    const sentMessages: SentMessage[] = result.value.items.map((item) => ({ ...item, status: 'sent' }));
    useMessagesStore.getState().mergeMessages(conversationId, sentMessages);

    const oldestSeqInPage = sentMessages.at(-1)?.seq ?? null;
    if (hasCaughtUpOnBackfill(result.value.nextBeforeSeq, oldestSeqInPage, alreadyKnownSeq)) return;
    cursor = result.value.nextBeforeSeq;
  }
}

/**
 * Connects the realtime socket for the whole signed-in session (release #4,
 * D-110) — call it from the component that renders for as long as the signed-in
 * shell does (`RootLayout`, `routes/router.tsx`) — never from a page. A page
 * unmounts on navigation (`/contacts`, `/profile` and `/statistics` hold no
 * socket consumer), and the connection would close with it.
 *
 * **Every caller would share one connection and one set of frame handlers.** Each
 * call used to build its own `createChatSocket` — two sockets per tab, and
 * every `message` frame merged twice — and `createChatSocket`'s idempotent
 * `connect` does nothing across *instances*. The instance now lives in
 * `sharedConnection`, reference-counted: the first caller opens it, the last
 * one out closes it (see `createSharedConnection` for why that close is
 * deferred a tick).
 *
 * A pushed message is Zustand's job, never TanStack Query's (ADR-007 §5,
 * D-107) — frames go straight into `messagesStore` through the same `merge`
 * every other source of a message goes through.
 */
export function useChatSocket(): void {
  const auth = useAuthContext();
  const chatService = useChatService();
  const myUserId = auth.status === 'signedIn' ? auth.user.id : null;

  useEffect(() => {
    if (auth.status !== 'signedIn') return;

    // Sign-out (or the last screen unmounting) releases it — no subscription
    // leaks across sessions, the same lifecycle reasoning that makes auth a
    // Context.
    return sharedConnection.acquire([chatService, myUserId], () => buildSocket(chatService, myUserId));
  }, [auth.status, chatService, myUserId]);
}

/**
 * Builds the session's socket, wired to the stores. Returned as a
 * `Connectable` whose `disconnect` also cancels the refresher and clears
 * `activeSocket`, so everything this instance owns goes when it does.
 */
function buildSocket(chatService: ChatService, myUserId: string | null): Connectable {
  const tokenStorage = createTokenStorage();
  const refresher = createConversationRefresher(chatService);
  // FR-3.7, D-165: the second tick. Lives and dies with the session's socket;
  // `useSync` reaches it through `noteStoredMessages`.
  const acker =
    myUserId === null
      ? null
      : createDeliveryAcker(
          (conversationId, seq) => chatService.markDelivered(conversationId, seq),
          myUserId,
        );

  const socket = createChatSocket({
    wsUrl: resolveWsUrl(
      getConfig().wsUrl,
      window.location,
      isNativeApp() ? getConfig().apiBaseUrl : undefined,
    ),
    getAccessToken: () => tokenStorage.get(),

    // The shell's offline banner reads this (`connectionStore`); the socket
    // reports, `shared/layouts/connection` decides what it means. This is the
    // one place status is reported: there is one shared socket.
    onStatus: (status) => {
      useConnectionStore.getState().dispatch({
        type: status === 'open' ? 'socket-open' : status === 'closed' ? 'socket-closed' : 'socket-stopped',
      });
    },

    onFrame: (frame) => {
      if (frame.type === 'message') {
        const message: SentMessage = { ...frame.message, status: 'sent' };
        void applyPushedMessage(chatService, message);
        // Stored in this device's store: that is what "delivered" means.
        acker?.note(message.conversationId, [message]);
        refresher.schedule();
        for (const listener of pushedMessageListeners) listener(message);
        return;
      }

      if (frame.type === 'reaction') {
        // Every new frame goes through the same merge() — a reaction is
        // not a message, it modifies one (release #7 plan). reactionPatch
        // hands mergeMessages the whole existing message with only
        // `reactions` replaced; a message this view has not loaded yet
        // (an older page) has nothing to patch, so it is skipped rather
        // than inserting an incomplete row (see reactionPatch's doc
        // comment, and merge.test.ts for the no-duplicate-render proof).
        const current = useMessagesStore.getState().byConversation[frame.conversationId]?.messages ?? [];
        const patched = reactionPatch(current, frame);
        if (patched) useMessagesStore.getState().mergeMessages(frame.conversationId, [patched]);
        return;
      }

      if (frame.type === 'poll') {
        // FR-5.17: the whole tally for this recipient, never a delta — replace the poll on
        // the message. A message this view has not loaded has nothing to patch.
        const current = useMessagesStore.getState().byConversation[frame.conversationId]?.messages ?? [];
        const patched = pollPatch(current, frame);
        if (patched) useMessagesStore.getState().mergeMessages(frame.conversationId, [patched]);
        return;
      }

      if (frame.type === 'read') {
        // FR-3.7: someone's read position moved. The member rows are what
        // "Seen by" counts over (`seenByMembers`), so patching `lastReadSeq`
        // there is the whole update — no refetch. The frame is a high-water
        // mark, so applying it twice, or out of order, changes nothing.
        useReadStateStore.getState().advanceRead(frame.conversationId, frame.userId, frame.lastReadSeq);
        // The reader's *other* device: its unread badge is the server's
        // number (see conversationRefresh), so refetch the list for it.
        if (frame.userId === myUserId) refresher.schedule();
        return;
      }

      if (frame.type === 'delivered') {
        // FR-3.7, D-165: someone's device stored the messages up to a mark —
        // the second tick. Patches `lastDeliveredSeq` in the member rows the
        // status line reads; a high-water mark, so a replay or an out-of-order
        // frame changes nothing. An old client never sees this branch: the
        // frame is additive and an unknown `type` falls through below.
        useReadStateStore
          .getState()
          .advanceDelivered(frame.conversationId, frame.userId, frame.lastDeliveredSeq);
        return;
      }

      // Everything else — `typing` (T6) today — goes to whoever is
      // subscribed. Nothing here writes it to a store: D-11 says typing is
      // never stored, and a store is exactly where it would survive a
      // reload. `presence` (FR-3.10, D-181) comes this way too: it is applied
      // to the friends-online query cache by `useFriendsOnlineFeed`, which the
      // shell mounts — a query cache, not a store, because the initial list is
      // pulled and the frames only patch it.
      for (const listener of frameListeners) listener(frame);
    },

    // FR-3.6: the socket is a delivery optimisation, not the system of
    // record, so a (re)connect must not assume nothing was missed while it
    // was down — refetch rather than trust the gap is empty. Conversations
    // (a new one, or one this device left) and every conversation whose
    // messages are already loaded both go through the same chatService the
    // rest of the app uses, so a refetch is indistinguishable from a normal
    // page load.
    onReconnect: () => {
      void chatService.listConversations().then((result) => {
        if (result.ok) useConversationsStore.getState().setConversations(result.value);
      });

      const loadedConversationIds = Object.keys(useMessagesStore.getState().byConversation);
      for (const conversationId of loadedConversationIds) {
        void backfillConversation(chatService, conversationId);
      }

      for (const listener of reconnectListeners) listener();
    },
  });

  return {
    connect() {
      activeSocket = socket;
      setActiveDeliveryAcker(acker);
      socket.connect();
    },
    disconnect() {
      refresher.cancel();
      acker?.stop();
      socket.disconnect();
      // Only clear the module-level handles if this instance is still the
      // current one — a replacement built for a different key has already
      // pointed `activeSocket` (and the acker) at itself by the time this one
      // is torn down.
      if (activeSocket === socket) {
        activeSocket = null;
        setActiveDeliveryAcker(null);
      }
    },
  };
}
