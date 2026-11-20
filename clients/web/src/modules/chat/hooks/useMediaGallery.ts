import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MediaGalleryKind } from '@chat/contract/api/conversation-browse';
import type { MessageDto } from '@chat/contract/api/message';
import {
  EMPTY_PAGED_LIST,
  allDone,
  appendPage,
  mergedVisible,
  nextCursor,
  nextStreamToFetch,
} from '@web/modules/chat/model/browse';
import type { PagedList } from '@web/modules/chat/model/browse';
import { useChatService } from './useChatService';

const PAGE_SIZE = 30;

/** The gallery tabs. Photos/Videos is two server kinds drawn as one grid. */
export type GalleryTab = 'media' | 'files' | 'links';

const KINDS: Readonly<Record<GalleryTab, readonly MediaGalleryKind[]>> = {
  media: ['image', 'video'],
  files: ['document'],
  links: ['link'],
};

/**
 * One gallery tab of one conversation (D-123): the newest page on mount, then
 * `loadMore` backwards by `nextBeforeSeq` — never an offset. Asked-for data,
 * but kept in `useState` rather than TanStack Query because it is a cursor walk
 * that is thrown away when the drawer closes; nothing else reads it.
 */
export function useMediaGallery(conversationId: string, tab: GalleryTab) {
  const chatService = useChatService();
  const kinds = KINDS[tab];
  const [streams, setStreams] = useState<readonly PagedList[]>(() => kinds.map(() => EMPTY_PAGED_LIST));
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const streamsRef = useRef(streams);
  streamsRef.current = streams;
  const inFlight = useRef(false);
  const generation = useRef(0);

  const loadMore = useCallback(() => {
    if (inFlight.current) return;
    const current = streamsRef.current;
    const index = nextStreamToFetch(current);
    const stream = current[index];
    const kind = kinds[index];
    if (stream === undefined || kind === undefined) return;
    const before = nextCursor(stream);
    if (before === undefined) return;

    const mine = generation.current;
    inFlight.current = true;
    setLoading(true);
    setFailed(false);
    void chatService.getMediaGallery(conversationId, kind, before, PAGE_SIZE).then((result) => {
      if (mine !== generation.current) return; // a tab or conversation switched mid-flight
      inFlight.current = false;
      setLoading(false);
      if (!result.ok) {
        setFailed(true);
        return;
      }
      setStreams((previous) =>
        previous.map((item, at) => (at === index ? appendPage(item, before, result.value) : item)),
      );
    });
  }, [chatService, conversationId, kinds]);

  // A fresh walk for every conversation and tab.
  useEffect(() => {
    generation.current += 1;
    inFlight.current = false;
    const fresh = kinds.map(() => EMPTY_PAGED_LIST);
    streamsRef.current = fresh;
    setStreams(fresh);
    setLoading(false);
    setFailed(false);
    loadMore();
  }, [kinds, loadMore]);

  const items: readonly MessageDto[] = useMemo(() => mergedVisible(streams), [streams]);
  const done = allDone(streams);

  // Two streams can answer a page that shows nothing new (the other stream
  // still bounds it). Keep going until something is visible or both are done.
  const visibleCount = items.length;
  const anyFetched = streams.some((stream) => stream.fetched);
  useEffect(() => {
    if (anyFetched && visibleCount === 0 && !done && !loading && !failed) loadMore();
  }, [anyFetched, visibleCount, done, loading, failed, loadMore]);

  return {
    items,
    /** Every stream has answered its last page. */
    done,
    loading,
    failed,
    loadMore,
    /** Nothing to show yet, and more may come. */
    initial: items.length === 0 && !done,
  };
}
