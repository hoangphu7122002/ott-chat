import type { ChatMessage } from './types';

/**
 * The highest server-assigned `seq` already known for a conversation — `0` if
 * nothing `sent` is known yet (every real `seq` is `>= 1`, FR-3.3).
 */
export function highestKnownSeq(messages: readonly ChatMessage[]): number {
  let max = 0;
  for (const message of messages) {
    if (message.status === 'sent' && message.seq > max) max = message.seq;
  }
  return max;
}

/**
 * Release #4's reconnect backfill (FR-3.6: the socket is a delivery
 * optimisation, not the system of record) fetches backwards from the newest
 * message, one page at a time, and this decides when it can stop — after
 * *any* number of missed messages, not just however many fit in one page.
 *
 * `nextBeforeSeq` is the cursor the page just fetched handed back (`null`
 * once there is no more history at all); `oldestSeqInPage` is the lowest
 * `seq` in that same page (`null` for an empty one). Backfill has caught up
 * once either there is no more history, or this page's oldest message is one
 * the client already had — everything newer than that was in this page or an
 * earlier one, and everything older was already known before the gap opened.
 */
export function hasCaughtUpOnBackfill(
  nextBeforeSeq: number | null,
  oldestSeqInPage: number | null,
  alreadyKnownSeq: number,
): boolean {
  if (nextBeforeSeq === null) return true;
  if (oldestSeqInPage === null) return true; // an empty page has nothing left to reconcile
  return oldestSeqInPage <= alreadyKnownSeq;
}
