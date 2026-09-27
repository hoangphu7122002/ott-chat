import { useAuthContext } from '@web/modules/auth';
import { seenByCount } from '@web/modules/chat/model/read-position';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReadStateStore } from '@web/stores/readStateStore';

export interface ReadIndicatorProps {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}

/**
 * "Seen by N", under your own messages (FR-3.7) — release #7, T4.
 *
 * **Only under your own.** A receipt on someone else's message tells you how
 * many people have read a message you did not send, which is not what the FR
 * asks for and is a small privacy leak besides.
 *
 * **A count, never a list.** FR-3.7 asks how many; who-read-what is more than
 * a client needs about the other people in a room. The arithmetic is in
 * `model/read-position.ts` so there is one definition of "has read this"
 * rather than one per component.
 *
 * Renders nothing rather than "seen by 0": an absent receipt already says
 * nobody has read it, and a row of zeroes down the pane is noise.
 *
 * **Once per thread (UI redesign T4).** This used to draw under *every* one of
 * your messages, so a thread of ten said "Seen by 1" ten times. A read mark is
 * a high-water mark: if someone has read message #40 they have read #12 too,
 * so every receipt below the newest is the same fact restated. The receipt
 * therefore lands on the newest of your messages that anyone has read, and
 * nowhere else — which is where Messenger and Zalo both put it.
 *
 * The "newest read one" is found from `messagesStore` rather than from a new
 * prop, because the answer is a property of the *thread*, not of this message,
 * and `MessageBubble` (which mounts this, and which another task owns) has no
 * business learning about read state to pass it down.
 */
export function ReadIndicator({ message, isMine }: ReadIndicatorProps) {
  const auth = useAuthContext();
  const members = useReadStateStore((state) =>
    message.status === 'sent' ? state.membersByConversation[message.conversationId] : undefined,
  );
  const messages = useMessagesStore((state) => state.byConversation[message.conversationId]?.messages);

  // A message still in flight has no `seq`, so nobody can have read it yet.
  if (!isMine || message.status !== 'sent') return null;
  if (auth.status !== 'signedIn' || members === undefined) return null;

  const count = seenByCount(members, message.seq, auth.user.id);
  if (count === 0) return null;

  const callerId = auth.user.id;
  const seq = message.seq;
  const carriedByANewerMessage = (messages ?? []).some(
    (candidate) =>
      candidate.status === 'sent' &&
      candidate.senderId === callerId &&
      candidate.seq > seq &&
      seenByCount(members, candidate.seq, callerId) > 0,
  );
  if (carriedByANewerMessage) return null;

  return (
    <span
      className="mt-0.5 px-1 text-[11px] leading-snug text-text-muted"
      aria-label={`seen by ${count}`}
    >
      Seen by {count}
    </span>
  );
}
