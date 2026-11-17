import { useEffect, useMemo, useRef, useState } from 'react';
import { advanceSeen, countUnseen, firstUnseenSeq } from '@web/modules/chat/model/unseen';
import type { ChatMessage } from '@web/modules/chat/model/types';

interface Marked {
  readonly conversationId: string;
  readonly seq: number;
}

/**
 * What the "Tin mới ↓ (N)" pill and the unread divider read.
 *
 * The water mark (`seenSeq`) moves forward only while the pane is at the
 * bottom, so a message that lands while the reader is scrolled up stays
 * unseen until they come back. All three rules are in `model/unseen.ts`; this
 * only holds the state.
 *
 * Each piece of state remembers which conversation it belongs to, because
 * TanStack Router re-renders this page with new params instead of remounting
 * it: the first render after a switch must not read the previous thread's mark.
 */
export function useUnseenMessages({
  conversationId,
  messages,
  loadedOnce,
  atBottom,
  myUserId,
  initialLastReadSeq,
}: {
  readonly conversationId: string;
  readonly messages: readonly ChatMessage[];
  readonly loadedOnce: boolean;
  readonly atBottom: boolean;
  readonly myUserId: string | null;
  /** The reader's server-side read position when the thread opened (frozen), or `null` while unknown. */
  readonly initialLastReadSeq: number | null;
}): { readonly unseenCount: number; readonly dividerSeq: number | null } {
  const [seen, setSeen] = useState<{ readonly conversationId: string; readonly seq: number | null } | null>(
    null,
  );
  const seenSeq = seen?.conversationId === conversationId ? seen.seq : null;

  useEffect(() => {
    if (!loadedOnce || !atBottom) return;
    const next = advanceSeen(seenSeq, messages);
    if (next !== seenSeq) setSeen({ conversationId, seq: next });
  }, [loadedOnce, atBottom, messages, seenSeq, conversationId]);

  const unseenCount = useMemo(() => countUnseen(messages, seenSeq, myUserId), [messages, seenSeq, myUserId]);

  const [divider, setDivider] = useState<Marked | null>(null);

  // The divider a thread opens with: where the reader had read up to.
  const initialDividerFor = useRef<string | null>(null);
  useEffect(() => {
    if (!loadedOnce || initialLastReadSeq === null || messages.length === 0) return;
    if (initialDividerFor.current === conversationId) return;
    initialDividerFor.current = conversationId;
    const first = firstUnseenSeq(messages, initialLastReadSeq, myUserId);
    if (first !== null) setDivider({ conversationId, seq: first });
  }, [loadedOnce, initialLastReadSeq, messages, myUserId, conversationId]);

  // A new divider each time unseen messages start piling up after the reader
  // had caught up: it moves to the first of them rather than staying behind.
  const previousUnseen = useRef(0);
  useEffect(() => {
    if (unseenCount > 0 && previousUnseen.current === 0) {
      const first = firstUnseenSeq(messages, seenSeq, myUserId);
      if (first !== null) setDivider({ conversationId, seq: first });
    }
    previousUnseen.current = unseenCount;
  }, [unseenCount, messages, seenSeq, myUserId, conversationId]);

  return {
    unseenCount,
    dividerSeq: divider?.conversationId === conversationId ? divider.seq : null,
  };
}
