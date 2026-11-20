import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { useMessagesStore } from '@web/stores/messagesStore';
import type { SendMessageRequest } from '@chat/contract/api/message';
import type { SendingMessage, SentMessage } from '@web/modules/chat/model/types';
import { pointerTo } from '@web/modules/chat/model/reply-quote';
import { describeSendFailure } from '@web/modules/chat/model/send-failure';
import { sendRespectingRateLimit } from '@web/modules/chat/model/rate-limit';
import type { SendFailure } from '@web/modules/chat/model/send-failure';
import { markFailed } from '@web/modules/chat/model/failed-send';
import { createSendQueue } from '@web/modules/chat/model/send-queue';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useChatService } from './useChatService';

interface FailedSend {
  readonly request: SendMessageRequest;
  readonly senderId: string;
  readonly failure: SendFailure;
}

export interface UseSendMessageOptions {
  /**
   * E06 (FR-11.1): called each time the server says "too many requests" and the
   * message is about to wait and go again — the page raises its toast from it.
   * The message itself is never dropped: see `sendRespectingRateLimit`.
   */
  readonly onRateLimited?: () => void;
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
export function useSendMessage(conversationId: string, options: UseSendMessageOptions = {}) {
  const auth = useAuthContext();
  // A ref, so a page that re-renders with a new callback does not rebuild
  // `attempt` — and with it the closures of sends already waiting in the queue.
  const onRateLimited = useRef(options.onRateLimited);
  useEffect(() => {
    onRateLimited.current = options.onRateLimited;
  });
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
        ...(request.replyToMessageId === undefined ? {} : { replyTo: pointerTo(request.replyToMessageId) }),
        ...(request.media === undefined ? {} : { media: request.media }),
        ...(request.poll === undefined ? {} : { poll: request.poll }),
      };
      mergeMessages(conversationId, [sendingMessage]);
      setFailed(null);

      // The retry loop runs *inside* the queue's lane, so a message waiting out a
      // 429 holds the ones typed after it — otherwise they would overtake it and
      // take lower `seq`s (FR-3.3). Same `request`, same `clientMsgId`, every time.
      const result = await sendQueue.enqueue(conversationId, () =>
        sendRespectingRateLimit(() => chatService.sendMessage(conversationId, request), {
          sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
          onRetrying: () => {
            mergeMessages(conversationId, [{ ...sendingMessage, retrying: true }]);
            onRateLimited.current?.();
          },
        }),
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

      const failure = describeSendFailure(result.error);
      // BUG-013: a failure Retry can still help is kept on the message itself, with
      // its request, and persisted: after a reload it is still failed and still
      // retryable, and nothing resends it until the person taps. One the server
      // refused stays out — a reload could only show it again, unretryable.
      if (failure.retryable) mergeMessages(conversationId, [markFailed(sendingMessage, request)]);
      setFailed({ request, senderId, failure });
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

  /**
   * Retry for one failed message — the one this tab just failed, or one that came
   * back from storage after a reload (BUG-013), which has the request on it.
   */
  const retryMessage = useCallback(
    (message: SendingMessage) => {
      const request =
        message.failed?.request ??
        (failed?.failure.retryable && failed.request.clientMsgId === message.clientMsgId
          ? failed.request
          : undefined);
      if (request === undefined) return;
      void attempt(request, message.senderId);
    },
    [attempt, failed],
  );

  return {
    send,
    retry,
    retryMessage,
    failedClientMsgId: failed?.request.clientMsgId ?? null,
    failure: failed?.failure ?? null,
  };
}
