import type { ReactionSummaryDto } from '@chat/contract/api/message';
import type { ChatMessage, SentMessage } from './types';

/** What a `ReactionFrame` (`contract/api/socket.ts`) carries, model-side. */
export interface ReactionSummaryUpdate {
  readonly messageId: string;
  readonly reactions: readonly ReactionSummaryDto[];
}

/**
 * Turns a `ReactionFrame` into the single message `merge()` needs to see to
 * apply it. A reaction is not a message; it *modifies* one, and the frame
 * carries the message's whole reaction summary, never a delta (T0's
 * `contract/api/socket.ts`) — so reconciling it means handing `merge()` the
 * *whole* existing message with only `reactions` replaced, not a fragment
 * keyed some other way. That is what keeps this on the exact same path every
 * other source of a message goes through (`useChatSocket`'s `mergeMessages`
 * call), rather than a second, parallel way to update the list — the shape
 * that produced release #4's duplicate-render bug (`merge.test.ts`).
 *
 * Returns `undefined` when the message is not in `current` — a reaction on a
 * message this conversation view has not loaded (an older page). There is no
 * stub to insert for it: an incomplete row would sort and render wrong, and
 * the next backfill or page load brings the message with its reactions
 * already attached.
 */
export function reactionPatch(
  current: readonly ChatMessage[],
  update: ReactionSummaryUpdate,
): SentMessage | undefined {
  const existing = current.find(
    (message): message is SentMessage => message.status === 'sent' && message.id === update.messageId,
  );
  if (!existing) return undefined;

  return { ...existing, reactions: update.reactions };
}

/**
 * Adds or replaces the caller's own reaction (FR-5.5). The server's
 * `(message_id, user_id)` primary key means "one reaction per person per
 * message" is a mechanism, not a rule this has to enforce (D-105) — so
 * setting a second code always replaces the first rather than adding a
 * second entry, the same upsert the real `PUT .../reactions` route performs.
 *
 * Used both by `MessageFooter`'s optimistic tap and by the mock `ChatService`
 * (the same aggregate math either side of the wire has to get right).
 */
export function setMyReaction(
  current: readonly ReactionSummaryDto[],
  code: string,
): readonly ReactionSummaryDto[] {
  const withoutMine = removeMyReaction(current);
  const existing = withoutMine.find((reaction) => reaction.code === code);

  if (existing) {
    return withoutMine.map((reaction) =>
      reaction.code === code ? { ...reaction, count: reaction.count + 1, mine: true } : reaction,
    );
  }

  return [...withoutMine, { code, count: 1, mine: true }];
}

/**
 * Removes whichever entry is the caller's own, if any — a no-op (same
 * reference back) when the caller has not reacted. A count that reaches zero
 * is dropped rather than kept at `{ count: 0 }`: nobody else is left holding
 * that code, so there is nothing left to render.
 */
export function removeMyReaction(current: readonly ReactionSummaryDto[]): readonly ReactionSummaryDto[] {
  const mine = current.find((reaction) => reaction.mine);
  if (!mine) return current;

  return current
    .map((reaction) =>
      reaction.code === mine.code ? { ...reaction, count: reaction.count - 1, mine: false } : reaction,
    )
    .filter((reaction) => reaction.count > 0);
}
