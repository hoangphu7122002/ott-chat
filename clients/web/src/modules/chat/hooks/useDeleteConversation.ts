import { useCallback, useState } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useChatService } from './useChatService';

export interface DeleteConversation {
  readonly pending: boolean;
  readonly error: FailureText | null;
  readonly clearError: () => void;
  /** Resolves `true` when the server took it and the list has been re-read. */
  readonly remove: (conversationId: string) => Promise<boolean>;
}

/**
 * Delete a conversation from the caller's own list (BUG-010) — Zalo's "Xóa hội
 * thoại": the thread leaves this list and this person's history is cleared; the
 * other side, and a group's membership, are untouched.
 *
 * Not optimistic, like pin and mute: the server owns the list. If the deleted
 * conversation is the one on screen, the view goes back to the list, since its
 * thread no longer has anything to show.
 */
export function useDeleteConversation(): DeleteConversation {
  const chatService = useChatService();
  const setConversations = useConversationsStore((state) => state.setConversations);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<FailureText | null>(null);

  const remove = useCallback(
    async (conversationId: string): Promise<boolean> => {
      setPending(true);
      setError(null);
      const result = await chatService.deleteConversation(conversationId);
      if (!result.ok) {
        setPending(false);
        setError(apiErrorText(result.error));
        return false;
      }
      const list = await chatService.listConversations();
      if (list.ok) setConversations(list.value);
      setPending(false);
      if (pathname === `/c/${conversationId}` || pathname.startsWith(`/c/${conversationId}/`)) {
        void navigate({ to: '/', replace: true });
      }
      return true;
    },
    [chatService, navigate, pathname, setConversations],
  );

  const clearError = useCallback(() => setError(null), []);
  return { pending, error, clearError, remove };
}
