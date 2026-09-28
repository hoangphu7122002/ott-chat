import { useEffect, useState } from 'react';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useChatService } from './useChatService';

/** Fetches the signed-in user's conversations once and pushes them into the store (FR-2.2, FR-4.1). */
export function useConversations() {
  const chatService = useChatService();
  const conversations = useConversationsStore((state) => state.conversations);
  const loaded = useConversationsStore((state) => state.loaded);
  const setConversations = useConversationsStore((state) => state.setConversations);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void chatService.listConversations().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setConversations(result.value);
      } else {
        setError(result.error.message);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [chatService, setConversations]);

  return { conversations, loading: !loaded && error === null, error };
}
