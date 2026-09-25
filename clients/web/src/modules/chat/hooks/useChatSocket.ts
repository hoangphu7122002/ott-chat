import { useEffect } from 'react';
import { getConfig } from '@web/configs';
import { LocalStorageTokenStorage, useAuthContext } from '@web/modules/auth';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import type { SentMessage } from '@web/modules/chat/model/types';
import { createChatSocket, resolveWsUrl } from '@web/modules/chat/services/chatSocket';
import { useChatService } from './useChatService';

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

    const tokenStorage = new LocalStorageTokenStorage();

    const socket = createChatSocket({
      wsUrl: resolveWsUrl(getConfig().wsUrl, window.location),
      getAccessToken: () => tokenStorage.get(),

      onFrame: (frame) => {
        if (frame.type !== 'message') return;
        const message: SentMessage = { ...frame.message, status: 'sent' };
        useMessagesStore.getState().mergeMessages(message.conversationId, [message]);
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
          void chatService.getMessages(conversationId, null, 50).then((result) => {
            if (!result.ok) return;
            const sentMessages: SentMessage[] = result.value.items.map((item) => ({
              ...item,
              status: 'sent',
            }));
            useMessagesStore.getState().mergeMessages(conversationId, sentMessages);
          });
        }
      },
    });

    socket.connect();

    // Sign-out (or unmount) closes it — no subscription leaks across sessions,
    // the same lifecycle reasoning that makes auth a Context.
    return () => {
      socket.disconnect();
    };
  }, [auth.status, chatService]);
}
