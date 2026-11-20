import { useCallback, useEffect, useState } from 'react';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { useAuthContext } from '@web/modules/auth';
import { useMessagesStore } from '@web/stores/messagesStore';
import { nextChoice, withMyChoice } from '@web/modules/chat/model/poll';
import type { SentMessage } from '@web/modules/chat/model/types';
import { useChatService } from './useChatService';

/** The most a `setTimeout` accepts; a poll that closes further away re-checks then. */
const MAX_TIMER_MS = 2_147_483_647;

/** The reader's clock, ticking once when the poll's `closesAt` passes — so a scheduled close shows on every screen without a frame. */
export function usePollNow(closesAt: string | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (closesAt === undefined) return;
    const at = Date.parse(closesAt);
    if (Number.isNaN(at)) return;
    const remaining = at - Date.now();
    // Already past: `now` was read after it, so the poll already reads as closed.
    if (remaining <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(remaining + 50, MAX_TIMER_MS));
    return () => clearTimeout(timer);
  }, [closesAt, now]);
  return now;
}

/**
 * Vote and close for one poll message (FR-5.17). A vote shows at once and is
 * rolled back if the server refuses it; the server's answer — the poll as this
 * reader sees it — replaces the guess. Close is not optimistic: the server decides.
 */
export function usePollActions(message: SentMessage) {
  const chatService = useChatService();
  const auth = useAuthContext();
  const viewerId = auth.status === 'signedIn' ? auth.user.id : null;
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<FailureText | null>(null);
  const { conversationId, id: messageId, poll } = message;

  const write = useCallback(
    (next: NonNullable<SentMessage['poll']>) => {
      const store = useMessagesStore.getState();
      const live = store.byConversation[conversationId]?.messages.find(
        (held): held is SentMessage => held.status === 'sent' && held.id === messageId,
      );
      if (live !== undefined && live.retractedAt === undefined) {
        store.mergeMessages(conversationId, [{ ...live, poll: next }]);
      }
    },
    [conversationId, messageId],
  );

  const vote = useCallback(
    async (optionId: string) => {
      if (poll === undefined || viewerId === null || busy) return;
      const optionIds = nextChoice(poll, optionId);
      setBusy(true);
      setError(null);
      write(withMyChoice(poll, optionIds, viewerId));
      const result = await chatService.votePoll(conversationId, messageId, optionIds);
      if (result.ok) {
        write(result.value);
      } else {
        write(poll);
        setError(
          result.error.status === 409 || result.error.code === 'CONFLICT'
            ? { key: 'poll.error.closed' }
            : result.error.status === undefined
              ? { key: 'poll.error.generic' }
              : apiErrorText(result.error),
        );
      }
      setBusy(false);
    },
    [busy, chatService, conversationId, messageId, poll, viewerId, write],
  );

  const close = useCallback(async () => {
    if (closing) return;
    setClosing(true);
    setError(null);
    const result = await chatService.closePoll(conversationId, messageId);
    if (result.ok) write(result.value);
    else setError(apiErrorText(result.error));
    setClosing(false);
  }, [chatService, closing, conversationId, messageId, write]);

  return { vote, close, busy, closing, error, viewerId };
}
