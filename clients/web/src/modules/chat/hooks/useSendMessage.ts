import { useCallback, useState } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { useMessagesStore } from '@web/stores/messagesStore';
import type { SendMessageRequest } from '@chat/contract/api/message';
import type { SendingMessage, SentMessage } from '@web/modules/chat/model/types';
import { useChatService } from './useChatService';

interface FailedSend {
  readonly request: SendMessageRequest;
  readonly senderId: string;
}

/**
 * Draws the message ⏳ sending before the server has seen it
 * (`requirements.md` UC step 2), then reconciles once the response — or a
 * failure — comes back. `retry` resends with the *same* `clientMsgId`
 * `send` first used, so `model.merge` replaces the sending copy instead of
 * showing two (FR-3.8) whichever attempt the server ends up keeping.
 */
export function useSendMessage(conversationId: string) {
  const auth = useAuthContext();
  const chatService = useChatService();
  const mergeMessages = useMessagesStore((state) => state.mergeMessages);
  const [failed, setFailed] = useState<FailedSend | null>(null);

  const attempt = useCallback(
    async (request: SendMessageRequest, senderId: string) => {
      const sendingMessage: SendingMessage = {
        status: 'sending',
        clientMsgId: request.clientMsgId,
        conversationId,
        senderId,
        kind: request.kind,
        body: request.body,
        createdAt: new Date().toISOString(),
      };
      mergeMessages(conversationId, [sendingMessage]);
      setFailed(null);

      const result = await chatService.sendMessage(conversationId, request);
      if (result.ok) {
        const sent: SentMessage = { ...result.value, status: 'sent' };
        mergeMessages(conversationId, [sent]);
        return;
      }

      setFailed({ request, senderId });
    },
    [chatService, conversationId, mergeMessages],
  );

  const send = useCallback(
    (request: SendMessageRequest) => {
      if (auth.status !== 'signedIn') return;
      void attempt(request, auth.user.id);
    },
    [attempt, auth],
  );

  const retry = useCallback(() => {
    if (!failed) return;
    void attempt(failed.request, failed.senderId);
  }, [attempt, failed]);

  return { send, retry, failedClientMsgId: failed?.request.clientMsgId ?? null };
}
