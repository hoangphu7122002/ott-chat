import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MessageDto } from '@chat/contract/api/message';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { useMessageActionsStore } from '@web/stores/messageActionsStore';
import { selectMessages, useMessagesStore } from '@web/stores/messagesStore';
import { pinSignal, visiblePin } from '@web/modules/chat/model/message-actions';
import { useRefreshGroup } from './useGroupAdmin';
import { useChatService } from './useChatService';

export interface PinnedMessage {
  /** The message pinned in this thread, or `null`: nothing pinned, or it was retracted. */
  readonly pinned: MessageDto | null;
  readonly unpin: () => Promise<boolean>;
  readonly unpinning: boolean;
  readonly error: FailureText | null;
}

/**
 * The thread's pinned message (FR-5.11, D-144).
 *
 * Read once on open and **again whenever the thread's newest pin line changes**
 * (`pinSignal`): pin changes are system messages, so another member's pin
 * reaches this client through the socket or `/sync` like any message, and that
 * message arriving is the cue — there is no second channel to keep alive. The
 * pinned id is mirrored into `messageActionsStore` for the per-message popovers,
 * which ask "is this the pinned one" without a request each.
 *
 * Unpinning re-reads the newest page afterwards (`useRefreshGroup`'s same
 * trick), so the line it wrote shows at once on this device rather than after a
 * socket round trip.
 */
export function usePinnedMessage(conversationId: string): PinnedMessage {
  const chatService = useChatService();
  const refresh = useRefreshGroup();
  const messages = useMessagesStore(selectMessages(conversationId));
  const setPinnedId = useMessageActionsStore((state) => state.setPinned);
  const signal = useMemo(() => pinSignal(messages), [messages]);

  const [fetched, setFetched] = useState<MessageDto | null>(null);
  const [unpinning, setUnpinning] = useState(false);
  const [error, setError] = useState<FailureText | null>(null);

  useEffect(() => {
    let cancelled = false;
    void chatService.getPinnedMessage(conversationId).then((result) => {
      if (!cancelled && result.ok) setFetched(result.value.message);
    });
    return () => {
      cancelled = true;
    };
    // `signal` is not read inside: it is the trigger.
  }, [chatService, conversationId, signal]);

  const pinned = useMemo(() => visiblePin(fetched, messages), [fetched, messages]);

  useEffect(() => {
    setPinnedId(conversationId, pinned?.id ?? null);
  }, [conversationId, pinned, setPinnedId]);

  const unpin = useCallback(async (): Promise<boolean> => {
    setUnpinning(true);
    setError(null);
    const result = await chatService.unpinMessage(conversationId);
    setUnpinning(false);
    if (!result.ok) {
      setError(apiErrorText(result.error));
      return false;
    }
    setFetched(null);
    await refresh(conversationId, { withMessages: true });
    return true;
  }, [chatService, conversationId, refresh]);

  return { pinned, unpin, unpinning, error };
}
