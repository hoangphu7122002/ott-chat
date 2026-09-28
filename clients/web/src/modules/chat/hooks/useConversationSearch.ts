import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EMPTY_PAGED_LIST,
  SEARCH_DEBOUNCE_MS,
  appendPage,
  isDone,
  nextCursor,
  searchableQuery,
} from '@web/modules/chat/model/browse';
import type { PagedList } from '@web/modules/chat/model/browse';
import { useChatService } from './useChatService';

const PAGE_SIZE = 20;

/**
 * Search in one conversation (D-123): `raw` is what is in the input. It is
 * debounced, trimmed and bounded (`searchableQuery`) before anything is sent,
 * and a response is only used if it answers the query **still** in the box —
 * typing on while an older search is in flight never shows the older answer.
 *
 * Retracted and pre-join messages are the server's to exclude, and it does
 * (FR-4.3, FR-5.6); nothing here filters them a second time.
 */
export function useConversationSearch(conversationId: string, raw: string) {
  const chatService = useChatService();
  const [query, setQuery] = useState<string | null>(null);
  const [list, setList] = useState<PagedList>(EMPTY_PAGED_LIST);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const listRef = useRef(list);
  listRef.current = list;
  const inFlight = useRef(false);
  const generation = useRef(0);

  // The debounce: the query only settles once typing pauses.
  useEffect(() => {
    const next = searchableQuery(raw);
    if (next === null) {
      setQuery(null);
      return undefined;
    }
    const timer = setTimeout(() => setQuery(next), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [raw]);

  const fetchPage = useCallback(
    (forQuery: string, from: PagedList) => {
      const before = nextCursor(from);
      if (before === undefined || inFlight.current) return;
      const mine = generation.current;
      inFlight.current = true;
      setLoading(true);
      setFailed(false);
      void chatService.searchMessages(conversationId, forQuery, before, PAGE_SIZE).then((result) => {
        if (mine !== generation.current) return;
        inFlight.current = false;
        setLoading(false);
        if (!result.ok) {
          setFailed(true);
          return;
        }
        setList((previous) => appendPage(previous, before, result.value));
      });
    },
    [chatService, conversationId],
  );

  // A new settled query is a new walk from the newest match.
  useEffect(() => {
    generation.current += 1;
    inFlight.current = false;
    listRef.current = EMPTY_PAGED_LIST;
    setList(EMPTY_PAGED_LIST);
    setLoading(false);
    setFailed(false);
    if (query !== null) fetchPage(query, EMPTY_PAGED_LIST);
  }, [query, fetchPage]);

  const loadMore = useCallback(() => {
    if (query !== null) fetchPage(query, listRef.current);
  }, [query, fetchPage]);

  const retry = loadMore;

  return {
    /** The query the shown results answer; `null` when nothing is being searched. */
    query,
    /** Typing has not settled into `query` yet. */
    pending: searchableQuery(raw) !== query,
    items: list.items,
    fetched: list.fetched,
    done: isDone(list),
    loading,
    failed,
    loadMore,
    retry,
  };
}
