/**
 * "Tin mới ↓ (N)" and the unread divider: which messages arrived while the
 * reader was not looking. Pure (ADR-007 §1); `useUnseenMessages` only wires it
 * to the pane.
 *
 * `seenSeq` is the highest `seq` the reader has had on screen at the bottom of
 * the thread. Everything after it from somebody else is unseen. It is `null`
 * until the thread has opened — a thread that has not loaded has nothing unseen.
 */
import type { ChatMessage, SentMessage } from './types';

/** A message that counts as "new" to the reader: sent, somebody else's, and not a system line or a retraction. */
function isNewToReader(message: ChatMessage, myUserId: string | null): message is SentMessage {
  return (
    message.status === 'sent' &&
    message.kind !== 'system' &&
    message.retractedAt === undefined &&
    message.senderId !== myUserId
  );
}

export function countUnseen(
  messages: readonly ChatMessage[],
  seenSeq: number | null,
  myUserId: string | null,
): number {
  if (seenSeq === null) return 0;
  let count = 0;
  for (const message of messages) {
    if (isNewToReader(message, myUserId) && message.seq > seenSeq) count += 1;
  }
  return count;
}

/** The `seq` the divider sits above, or `null` when nothing is unseen. */
export function firstUnseenSeq(
  messages: readonly ChatMessage[],
  seenSeq: number | null,
  myUserId: string | null,
): number | null {
  if (seenSeq === null) return null;
  let first: number | null = null;
  for (const message of messages) {
    if (
      isNewToReader(message, myUserId) &&
      message.seq > seenSeq &&
      (first === null || message.seq < first)
    ) {
      first = message.seq;
    }
  }
  return first;
}

/**
 * The water mark after the reader has been at the bottom: the newest `seq` in
 * the list, never lower than before. Own messages and system lines move it too
 * — being at the bottom means everything above was in view.
 */
export function advanceSeen(seenSeq: number | null, messages: readonly ChatMessage[]): number | null {
  let newest = seenSeq;
  for (const message of messages) {
    if (message.status === 'sent' && (newest === null || message.seq > newest)) newest = message.seq;
  }
  return newest;
}
