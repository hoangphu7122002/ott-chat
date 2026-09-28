import type { MemberDto } from '@chat/contract/api/member';
import { seenByCount } from './read-position';
import type { ChatMessage } from './types';

/**
 * How a thread is laid out: which rows are system lines, where a sender's run
 * starts and ends, where a day opens, and which message carries the read
 * receipt. Pure (ADR-007 §1). `ConversationPage` and `ReadIndicator` only
 * draw what these return.
 *
 * **System lines are excluded first (C1, plan §4).** A `kind: 'system'`
 * message is a centred line, not a bubble. It takes no side, never starts or
 * continues a run, never has a run avatar and never carries a receipt. That
 * exclusion runs *before* the `isMine`, run and receipt rules, not inside
 * them. A system line's `senderId` is its actor, so if it reached the run rule
 * it would glue itself to the actor's messages, and if it reached the receipt
 * rule "You renamed the group" could take "Seen by 3" off your newest real
 * message.
 */

/**
 * How far apart two messages from the same sender may be and still read as
 * one run. Five minutes is what both reference apps use.
 */
export const RUN_BREAK_MS = 5 * 60 * 1000;

export function isSystemMessage(message: ChatMessage): boolean {
  return message.kind === 'system';
}

function startOfDay(at: Date): number {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
}

export function sameDay(a: string, b: string): boolean {
  return startOfDay(new Date(a)) === startOfDay(new Date(b));
}

/** Same sender, same day, close in time, and neither one a system line. */
export function continuesRun(previous: ChatMessage, next: ChatMessage): boolean {
  if (isSystemMessage(previous) || isSystemMessage(next)) return false;
  if (previous.senderId !== next.senderId) return false;
  if (!sameDay(previous.createdAt, next.createdAt)) return false;
  return new Date(next.createdAt).getTime() - new Date(previous.createdAt).getTime() < RUN_BREAK_MS;
}

export type ThreadRow =
  | { readonly kind: 'system'; readonly message: ChatMessage; readonly opensDay: boolean }
  | {
      readonly kind: 'message';
      readonly message: ChatMessage;
      readonly opensDay: boolean;
      readonly isMine: boolean;
      readonly startsRun: boolean;
      readonly endsRun: boolean;
    };

/** One row per message, in order. */
export function layoutThread(
  messages: readonly ChatMessage[],
  myUserId: string | null,
): readonly ThreadRow[] {
  return messages.map((message, index) => {
    const previous = index > 0 ? messages[index - 1] : undefined;
    const next = index + 1 < messages.length ? messages[index + 1] : undefined;
    const opensDay = previous === undefined || !sameDay(previous.createdAt, message.createdAt);

    // The exclusion, before any rule that looks at a side or a run.
    if (isSystemMessage(message)) return { kind: 'system', message, opensDay };

    const startsRun = opensDay || previous === undefined || !continuesRun(previous, message);
    const endsRun = next === undefined || !continuesRun(message, next);
    return { kind: 'message', message, opensDay, isMine: message.senderId === myUserId, startsRun, endsRun };
  });
}

/**
 * The `seq` of the one message that shows "Seen by", or `null` for none: the
 * newest of the caller's own **non-system** sent messages that some other
 * current member has read. The mark is a high-water mark, so a receipt lower
 * down would repeat the same fact. `members` is `items` only.
 */
export function receiptSeq(
  messages: readonly ChatMessage[],
  members: readonly MemberDto[],
  myUserId: string,
): number | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === undefined || isSystemMessage(message)) continue;
    if (message.status !== 'sent' || message.senderId !== myUserId) continue;
    if (seenByCount(members, message.seq, myUserId) > 0) return message.seq;
  }
  return null;
}
