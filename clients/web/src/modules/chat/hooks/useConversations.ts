import { useEffect, useState } from 'react';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useChatService } from './useChatService';

/** Fetches the signed-in user's conversations once and pushes them into the store (FR-2.2, FR-4.1). */
export function useConversations() {
  const chatService = useChatService();
  const conversations = useConversationsStore((state) => state.conversations);
  const loaded = useConversationsStore((state) => state.loaded);
  const setConversations = useConversationsStore((state) => state.setConversations);
  // A `FailureText`, not a sentence (T22): the hook has no locale and the view
  // that renders it does. See `apiErrorText`.
  const [error, setError] = useState<FailureText | null>(null);

  useEffect(() => {
    let cancelled = false;

    void chatService.listConversations().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setConversations(result.value);
      } else {
        setError(apiErrorText(result.error));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [chatService, setConversations]);

  return { conversations, loading: !loaded && error === null, error };
}
