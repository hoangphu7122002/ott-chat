import { useCallback, useState } from 'react';
import type { UpdateConversationPreferencesRequest } from '@chat/contract/api/conversation';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useChatService } from './useChatService';

export interface ConversationPreferences {
  /** Which conversation's change is in flight, if any. */
  readonly pending: string | null;
  readonly error: FailureText | null;
  readonly clearError: () => void;
  /** Resolves `true` when the server took it and the list has been re-read. */
  readonly change: (conversationId: string, change: UpdateConversationPreferencesRequest) => Promise<boolean>;
}

/**
 * Pin or mute a conversation in the caller's own list (FR-2.8, D-144).
 *
 * Not optimistic, on purpose. The server owns the order of the list — a pin
 * moves a row to the top, a seventh pin is refused with a 409 that says what to
 * do — so patching the row locally would mean re-implementing both and showing
 * a state the server may then contradict. The write is one small request; the
 * list is re-read after it and the row moves when the server says it moved.
 */
export function useConversationPreferences(): ConversationPreferences {
  const chatService = useChatService();
  const setConversations = useConversationsStore((state) => state.setConversations);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<FailureText | null>(null);

  const change = useCallback(
    async (conversationId: string, update: UpdateConversationPreferencesRequest): Promise<boolean> => {
      setPending(conversationId);
      setError(null);
      const result = await chatService.setConversationPreferences(conversationId, update);
      if (!result.ok) {
        setPending(null);
        setError(apiErrorText(result.error));
        return false;
      }
      const list = await chatService.listConversations();
      if (list.ok) setConversations(list.value);
      setPending(null);
      return true;
    },
    [chatService, setConversations],
  );

  const clearError = useCallback(() => setError(null), []);
  return { pending, error, clearError, change };
}
