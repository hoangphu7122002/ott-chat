import { useEffect } from 'react';
import { getConfig } from '@web/configs';
import { createTokenStorage, useAuthContext } from '@web/modules/auth';
import { isNativeApp } from '@web/shared/platform';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useConnectionStore } from '@web/stores/connectionStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { hasCaughtUpOnBackfill, highestKnownSeq } from '@web/modules/chat/model/backfill';
import { reactionPatch } from '@web/modules/chat/model/reactions';
import type { SentMessage } from '@web/modules/chat/model/types';
import { createChatSocket, resolveWsUrl } from '@web/modules/chat/services/chatSocket';
import type { ChatSocket } from '@web/modules/chat/services/chatSocket';
import type { ChatService } from '@web/modules/chat/services/chatService';
import type { ClientFrame, SocketFrame } from '@chat/contract/api/socket';
import { createConversationRefresher } from './conversationRefresh';
import { useChatService } from './useChatService';

const BACKFILL_PAGE_SIZE = 50;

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
 * D-110) — call it once from a component that renders for as long as a
 * signed-in screen does (`ConversationListPage`, `ConversationPage`; both only
 * ever render once `auth.status === 'signedIn'`, same invariant as
 * `useChatService`). A second mount is harmless: `createChatSocket`'s
 * `connect`/`disconnect` are idempotent, so this only ever holds one open
 * connection no matter how many chat screens call it.
 *
 * A pushed message is Zustand's job, never TanStack Query's (ADR-007 §5,
 * D-107) — frames go straight into `messagesStore` through the same `merge`
 * every other source of a message goes through.
 */
export function useChatSocket(): void {
  const auth = useAuthContext();
  const chatService = useChatService();

  useEffect(() => {
    if (auth.status !== 'signedIn') return;

    const tokenStorage = createTokenStorage();
    const refresher = createConversationRefresher(chatService);

    const socket = createChatSocket({
      wsUrl: resolveWsUrl(
        getConfig().wsUrl,
        window.location,
        isNativeApp() ? getConfig().apiBaseUrl : undefined,
      ),
      getAccessToken: () => tokenStorage.get(),

      // The shell's offline banner reads this (`connectionStore`); the socket
      // reports, `shared/layouts/connection` decides what it means.
      onStatus: (status) => {
        useConnectionStore.getState().dispatch({
          type: status === 'open' ? 'socket-open' : status === 'closed' ? 'socket-closed' : 'socket-stopped',
        });
      },

      onFrame: (frame) => {
        if (frame.type === 'message') {
          const message: SentMessage = { ...frame.message, status: 'sent' };
          useMessagesStore.getState().mergeMessages(message.conversationId, [message]);
          refresher.schedule();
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

        // Everything else — `typing` (T6) today — goes to whoever is
        // subscribed. Nothing here writes it to a store: D-11 says typing is
        // never stored, and a store is exactly where it would survive a
        // reload. `presence` is not handled and never will be: D-10 chose
        // pull, and `PresenceFrame` is declared but never sent.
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

    activeSocket = socket;
    socket.connect();

    // Sign-out (or unmount) closes it — no subscription leaks across sessions,
    // the same lifecycle reasoning that makes auth a Context.
    return () => {
      refresher.cancel();
      socket.disconnect();
      // Only clear the module-level handle if this effect's own instance is
      // still the current one — StrictMode's synchronous mount→cleanup→mount
      // (see chatSocket.ts's `generation` comment) can start a second
      // instance before this cleanup runs, and that instance's own effect
      // has already pointed `activeSocket` at itself by then.
      if (activeSocket === socket) activeSocket = null;
    };
  }, [auth.status, chatService]);
}
