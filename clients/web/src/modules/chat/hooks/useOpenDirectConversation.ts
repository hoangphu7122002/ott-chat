import { useCallback, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useChatService } from './useChatService';

/**
 * Opens (or creates, the first time) the direct conversation with `userId`
 * and goes to it — UC-01's precondition, from anywhere that shows a person.
 * The server makes this idempotent per pair, so a second tap lands in the
 * same conversation rather than a new one.
 */
export function useOpenDirectConversation() {
  const chatService = useChatService();
  const navigate = useNavigate();
  const [pendingUserId, setPendingUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback(
    (userId: string) => {
      setPendingUserId(userId);
      setError(null);
      void chatService.openDirectConversation(userId).then((result) => {
        setPendingUserId(null);
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        void navigate({ to: '/c/$conversationId', params: { conversationId: result.value.id } });
      });
    },
    [chatService, navigate],
  );

  return { open, pendingUserId, error };
}
