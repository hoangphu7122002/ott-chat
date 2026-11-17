/**
 * Whether the thread should scroll itself to the bottom after the list changed.
 * Pure, so the rule is a unit test instead of a bug reproduced by hand.
 *
 * - A prepended page (older history) never follows: restoring the reader's
 *   place beats following the bottom, and only one of the two can win.
 * - Somebody else's message follows only if the reader was already near the
 *   bottom — otherwise it would yank them away from what they are reading,
 *   and the "new messages" pill is how they get back.
 * - The reader's own just-sent message always follows: they want to see it.
 */
import type { ChatMessage } from './types';

export function shouldFollowBottom(input: {
  readonly nearBottom: boolean;
  readonly prependPending: boolean;
  readonly appendedOwn: boolean;
}): boolean {
  if (input.prependPending) return false;
  return input.nearBottom || input.appendedOwn;
}

/** Stable across `sending` → `sent`, which gains an `id` but keeps its `clientMsgId`. */
export function messageKey(message: ChatMessage): string {
  return message.clientMsgId;
}

/** True when the newest message is one the reader wrote and was not the newest before. */
export function appendedOwnMessage(
  previousNewestKey: string | null,
  messages: readonly ChatMessage[],
  myUserId: string | null,
): boolean {
  const newest = messages.at(-1);
  if (newest === undefined || previousNewestKey === null) return false;
  return messageKey(newest) !== previousNewestKey && newest.senderId === myUserId;
}
