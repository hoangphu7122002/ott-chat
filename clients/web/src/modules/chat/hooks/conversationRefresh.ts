import { useConversationsStore } from '@web/stores/conversationsStore';
import type { ChatService } from '@web/modules/chat/services/chatService';

const DEBOUNCE_MS = 300;

/**
 * A message arrived or was sent: the conversation list's preview, order and
 * unread count are the server's to compute (system, media and retracted
 * messages each preview differently), so refetch rather than patch. Debounced,
 * so a burst of frames costs one request.
 */
export function createConversationRefresher(chatService: Pick<ChatService, 'listConversations'>) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    schedule(): void {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void chatService.listConversations().then((result) => {
          if (result.ok) useConversationsStore.getState().setConversations(result.value);
        });
      }, DEBOUNCE_MS);
    },
    cancel(): void {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
