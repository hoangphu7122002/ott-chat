import { useCallback, useRef, useState } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { useMessagesStore } from '@web/stores/messagesStore';
import type { SendMessageRequest } from '@chat/contract/api/message';
import type { SendingMessage, SentMessage } from '@web/modules/chat/model/types';
import { describeSendFailure } from '@web/modules/chat/model/send-failure';
import type { SendFailure } from '@web/modules/chat/model/send-failure';
import { createSendQueue } from '@web/modules/chat/model/send-queue';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useChatService } from './useChatService';

interface FailedSend {
  readonly request: SendMessageRequest;
  readonly senderId: string;
  readonly failure: SendFailure;
}

export interface UseSendMessageOptions {
  readonly onSent?: (message: SentMessage) => void;
}

/**
 * One queue for the whole tab, keyed by conversation: a request goes out only
 * after the previous one in that conversation was answered, so the server's
 * `seq` follows the order the user typed (FR-3.3). Module-level, not per hook
 * instance, so remounting the page cannot start a second lane.
 */
const sendQueue = createSendQueue();

/**
 * Draws the message ⏳ sending before the server has seen it
 * (`requirements.md` UC step 2), then reconciles once the response — or a
 * failure — comes back. `retry` resends with the *same* `clientMsgId`
 * `send` first used, so `model.merge` replaces the sending copy instead of
 * showing two (FR-3.8) whichever attempt the server ends up keeping.
 */
export function useSendMessage(conversationId: string, options?: UseSendMessageOptions) {
  const auth = useAuthContext();
  const chatService = useChatService();
  const mergeMessages = useMessagesStore((state) => state.mergeMessages);
  const [failed, setFailed] = useState<FailedSend | null>(null);
  const onSentRef = useRef(options?.onSent);
  onSentRef.current = options?.onSent;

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

      const result = await sendQueue.enqueue(conversationId, () =>
        chatService.sendMessage(conversationId, request),
      );
      if (result.ok) {
        const sent: SentMessage = { ...result.value, status: 'sent' };
        mergeMessages(conversationId, [sent]);
        onSentRef.current?.(sent);
        void chatService.listConversations().then((list) => {
          if (list.ok) useConversationsStore.getState().setConversations(list.value);
        });
        return;
      }

      setFailed({ request, senderId, failure: describeSendFailure(result.error) });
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
    if (!failed?.failure.retryable) return;
    void attempt(failed.request, failed.senderId);
  }, [attempt, failed]);

  return {
    send,
    retry,
    failedClientMsgId: failed?.request.clientMsgId ?? null,
    failure: failed?.failure ?? null,
  };
}
