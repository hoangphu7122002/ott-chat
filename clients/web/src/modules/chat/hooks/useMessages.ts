import { useCallback, useEffect, useState } from 'react';
import type { FailureText } from '@web/shared/i18n';
import { selectMessages, selectNextBeforeSeq, useMessagesStore } from '@web/stores/messagesStore';
import type { SentMessage } from '@web/modules/chat/model/types';
import { describeLoadFailure } from '@web/modules/chat/model/load-failure';
import { useChatService } from './useChatService';

const PAGE_SIZE = 50;

/**
 * Loads the newest page of a conversation's history on mount (and again if
 * `conversationId` changes), and offers `loadMore` for the page before that —
 * `?before=<seq>`, never an offset (FR-3.2). Every page goes through
 * `mergeMessages` (`model.merge`), the same as an optimistic send and its ack.
 */
export function useMessages(conversationId: string) {
  const chatService = useChatService();
  const messages = useMessagesStore(selectMessages(conversationId));
  const nextBeforeSeq = useMessagesStore(selectNextBeforeSeq(conversationId));
  const mergeMessages = useMessagesStore((state) => state.mergeMessages);
  const setNextBeforeSeq = useMessagesStore((state) => state.setNextBeforeSeq);
  const [loadedOnce, setLoadedOnce] = useState(false);
  // Set only by the first page: a 403/404 there means there is no
  // conversation here to show (W-11), not a page that failed to load.
  const [loadError, setLoadError] = useState<FailureText | null>(null);

  const loadPage = useCallback(
    async (beforeSeq: number | null) => {
      const result = await chatService.getMessages(conversationId, beforeSeq, PAGE_SIZE);
      if (!result.ok) {
        if (beforeSeq === null) setLoadError(describeLoadFailure(result.error));
        return;
      }

      const sentMessages: SentMessage[] = result.value.items.map((item) => ({ ...item, status: 'sent' }));
      mergeMessages(conversationId, sentMessages);
      setNextBeforeSeq(conversationId, result.value.nextBeforeSeq);
    },
    [chatService, conversationId, mergeMessages, setNextBeforeSeq],
  );

  useEffect(() => {
    setLoadedOnce(false);
    setLoadError(null);
    void loadPage(null).then(() => {
      setLoadedOnce(true);
    });
  }, [loadPage]);

  // One older page at a time: a scroll handler fires many events while the
  // reader is at the top, and each one must not become another request.
  const [loadingMore, setLoadingMore] = useState(false);
  const loadMore = useCallback(() => {
    if (nextBeforeSeq === null || loadingMore) return;
    setLoadingMore(true);
    void loadPage(nextBeforeSeq).finally(() => {
      setLoadingMore(false);
    });
  }, [loadPage, loadingMore, nextBeforeSeq]);

  // Messages already in the store — hydrated from the cache (D-119), or from an
  // earlier visit this session — are a first page as far as the pane is
  // concerned: it scrolls to them now instead of waiting on the network.
  const shown = loadedOnce || messages.length > 0;

  return {
    messages,
    hasMore: shown && nextBeforeSeq !== null,
    loadedOnce: shown,
    loadingMore,
    loadMore,
    loadError,
  };
}
