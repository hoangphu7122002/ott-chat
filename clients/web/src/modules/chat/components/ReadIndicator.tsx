import { useAuthContext } from '@web/modules/auth';
import { seenByCount } from '@web/modules/chat/model/read-position';
import type { ChatMessage } from '@web/modules/chat/model/types';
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
 */
export function ReadIndicator({ message, isMine }: ReadIndicatorProps) {
  const auth = useAuthContext();
  const members = useReadStateStore((state) =>
    message.status === 'sent' ? state.membersByConversation[message.conversationId] : undefined,
  );

  // A message still in flight has no `seq`, so nobody can have read it yet.
  if (!isMine || message.status !== 'sent') return null;
  if (auth.status !== 'signedIn' || members === undefined) return null;

  const count = seenByCount(members, message.seq, auth.user.id);
  if (count === 0) return null;

  return (
    <span className="text-[11px] text-slate-400" aria-label={`seen by ${count}`}>
      Seen by {count}
    </span>
  );
}
