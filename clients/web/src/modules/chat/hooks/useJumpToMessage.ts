import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { selectMessages, selectNextBeforeSeq, useMessagesStore } from '@web/stores/messagesStore';
import { useJumpStore } from '@web/stores/jumpStore';
import { planJump } from '@web/modules/chat/model/browse';
import type { SentMessage } from '@web/modules/chat/model/types';
import { useChatService } from './useChatService';

/** Same page size as `useMessages`, so a walk back loads the pages scrolling would. */
const PAGE_SIZE = 50;
/** A walk back stops after this many pages (2 000 messages) rather than run away. */
const MAX_PAGES = 40;
/** How long a jumped-to message stays highlighted. */
const HIGHLIGHT_MS = 2000;
const HIGHLIGHT_CLASSES = ['ring-2', 'ring-accent', 'bg-accent-soft'];

/** Scrolls `pane` so `row` sits in its middle. */
function centre(pane: HTMLElement, row: HTMLElement): void {
  const paneBox = pane.getBoundingClientRect();
  const rowBox = row.getBoundingClientRect();
  pane.scrollTop += rowBox.top - paneBox.top - (pane.clientHeight - rowBox.height) / 2;
  // The thread learns where the reader is from its own scroll handler; a
  // synthetic scroll tells it now, so it stops pinning to the bottom before
  // the next resize rather than after it.
  pane.dispatchEvent(new Event('scroll'));
}

/**
 * Centres `row`, and keeps it centred while the history loaded above it
 * finishes laying out — its images and posters load after React is done, and
 * each one would otherwise push the row down and out of view. Lets go on the
 * reader's first wheel, touch or key, or after `HIGHLIGHT_MS`.
 */
function anchorRow(pane: HTMLElement, row: HTMLElement): void {
  centre(pane, row);
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => centre(pane, row));
  Array.from(pane.children).forEach((child) => observer.observe(child));
  const release = () => {
    observer.disconnect();
    pane.removeEventListener('wheel', release);
    pane.removeEventListener('touchstart', release);
    pane.removeEventListener('keydown', release);
  };
  pane.addEventListener('wheel', release, { passive: true });
  pane.addEventListener('touchstart', release, { passive: true });
  pane.addEventListener('keydown', release);
  setTimeout(release, HIGHLIGHT_MS);
}

/**
 * Jump to message (release #11 C4): when search asks for a `seq` in this
 * conversation (`jumpStore`), scroll the thread to it and highlight it briefly.
 *
 * If it is not loaded, history is walked back page by page **into the same
 * store through `mergeMessages`** — never a second list (`planJump` says why
 * a page fetched only around the target would not do). Rows are found by the
 * `data-seq` attribute the thread puts on every sent row, inside `paneRef`,
 * the thread's one scrolling element.
 */
export function useJumpToMessage(
  conversationId: string,
  paneRef: RefObject<HTMLElement | null>,
  loadedOnce: boolean,
): void {
  const chatService = useChatService();
  const target = useJumpStore((state) => state.target);
  const settle = useJumpStore((state) => state.settle);
  const messages = useMessagesStore(selectMessages(conversationId));
  const nextBeforeSeq = useMessagesStore(selectNextBeforeSeq(conversationId));
  const mergeMessages = useMessagesStore((state) => state.mergeMessages);
  const setNextBeforeSeq = useMessagesStore((state) => state.setNextBeforeSeq);

  const inFlight = useRef(false);
  const pages = useRef<{ nonce: number; count: number }>({ nonce: -1, count: 0 });

  useEffect(() => {
    if (target === null || target.conversationId !== conversationId || !loadedOnce) return undefined;
    if (inFlight.current) return undefined;
    if (pages.current.nonce !== target.nonce) pages.current = { nonce: target.nonce, count: 0 };

    const plan = planJump(messages, nextBeforeSeq, target.seq);

    if (plan.kind === 'unreachable' || (plan.kind === 'fetch' && pages.current.count >= MAX_PAGES)) {
      settle(target.nonce);
      return undefined;
    }

    if (plan.kind === 'fetch') {
      inFlight.current = true;
      pages.current.count += 1;
      void chatService
        .getMessages(conversationId, plan.beforeSeq, PAGE_SIZE)
        .then((result) => {
          // Released before the merge, so the re-render the merge causes can
          // take the next step of the walk.
          inFlight.current = false;
          if (!result.ok) {
            settle(target.nonce);
            return;
          }
          const page: SentMessage[] = result.value.items.map((item) => ({ ...item, status: 'sent' }));
          setNextBeforeSeq(conversationId, result.value.nextBeforeSeq);
          mergeMessages(conversationId, page);
        })
        .catch(() => {
          inFlight.current = false;
          settle(target.nonce);
        });
      return undefined;
    }

    // present: wait a frame, so the thread's own layout effect (which may pin
    // to the bottom after a prepend) has run before this positions the pane.
    const frame = requestAnimationFrame(() => {
      settle(target.nonce);
      const pane = paneRef.current;
      const row = pane?.querySelector<HTMLElement>(`[data-seq="${target.seq}"]`);
      if (!pane || !row) return;
      anchorRow(pane, row);
      row.focus({ preventScroll: true });
      row.classList.add(...HIGHLIGHT_CLASSES);
      // Not cleared on cleanup: settling the target re-runs this effect at
      // once, and the highlight must outlive that.
      setTimeout(() => row.classList.remove(...HIGHLIGHT_CLASSES), HIGHLIGHT_MS);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [
    target,
    conversationId,
    loadedOnce,
    messages,
    nextBeforeSeq,
    chatService,
    mergeMessages,
    setNextBeforeSeq,
    paneRef,
    settle,
  ]);
}
