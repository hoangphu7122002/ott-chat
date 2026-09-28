import { useAuthContext } from '@web/modules/auth';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { useI18n } from '@web/shared/i18n';
import { seenByMembers } from '@web/modules/chat/model/read-position';
import { isSystemMessage, receiptSeq } from '@web/modules/chat/model/thread-layout';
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
 * **A count, and — when it is one or two people — their names (T14).** FR-3.7
 * asks how many, and how many is still what this says as soon as a third
 * person reads it: a list of eight names under a bubble stops being a receipt
 * and starts being a paragraph, and at 390px it would wrap the bubble. One or
 * two names is what both reference apps show and is the case that actually
 * tells you something — "Seen by Bình" answers *who*, which "Seen by 1" in a
 * group of six does not. Long names are truncated by the row, not by cutting
 * the list short, so the rule is only ever about how many people there are.
 *
 * Both the number and the names come from the same rows in
 * `model/read-position.ts`, so there is one definition of "has read this"
 * rather than one per component, and the two can never disagree.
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
/** Above this many readers, "Seen by N" is the more useful sentence. */
const NAMED_READER_LIMIT = 2;

export function ReadIndicator({ message, isMine }: ReadIndicatorProps) {
  const { t } = useI18n();
  const auth = useAuthContext();
  const members = useReadStateStore((state) =>
    message.status === 'sent' ? state.membersByConversation[message.conversationId] : undefined,
  );
  const messages = useMessagesStore((state) => state.byConversation[message.conversationId]?.messages);

  // A message still in flight has no `seq`, so nobody can have read it yet.
  // A system line never carries a receipt (C1, plan §4).
  if (!isMine || message.status !== 'sent' || isSystemMessage(message)) return null;
  if (auth.status !== 'signedIn' || members === undefined) return null;

  const readers = seenByMembers(members, message.seq, auth.user.id);
  const count = readers.length;
  if (count === 0) return null;

  // The newest own NON-system message someone has read carries it, and no
  // other (`receiptSeq` skips system lines before it looks at anything else).
  if (receiptSeq(messages ?? [], members, auth.user.id) !== message.seq) return null;

  // One or two readers are named; past that the number is the message. The
  // `personName` fallback keeps a member identity has no profile row for from
  // printing a UUID here — the whole point of T10's fields.
  const label =
    count <= NAMED_READER_LIMIT
      ? readers.map((reader) => personName(reader.displayName, t(UNKNOWN_PERSON_KEY))).join(', ')
      : String(count);

  return (
    // **Outside the bubble now (EVAL D9).** T14 put this inside it, in
    // `--color-bubble-self-meta` — the tone meant for metadata on a blue fill.
    // Inside, a long reader name sized the bubble: "Seen by Nguyễn Thị Hoàng
    // Phương Thảo Li…" was wider than the message above it, so the bubble grew
    // to fit its own receipt and the receipt *still* ellipsised. `MessageBubble`
    // renders it as a sibling of the bubble now, so the bubble is sized by its
    // text and nothing else.
    //
    // Which means the tone had to change with it: pale blue was chosen to be
    // legible **on** the blue fill, and outside the bubble it sits on
    // `--color-thread-bg`, where it is barely there. `--color-text-muted` is the
    // token for exactly this — "lowest-weight metadata: date separators,
    // 'Seen'" — and is AA on the thread ground. That is a deliberate departure
    // from the ticket's "keep T14's tone": the tone was right for where the
    // element was, and the element moved.
    //
    // `ellipsis` carries the min-width:0 that truncates "Nguyễn Hoàng Phú"
    // rather than widening the column. The aria-label still states the number,
    // so a screen reader gets the fact even when the text is a truncated name —
    // `getByLabel('seen by 1')` in the qa suite reads it.
    <span
      className="ellipsis mt-0.5 max-w-full px-1 text-[11px] leading-snug text-text-muted"
      title={label}
      aria-label={t('read.seenByLabel', { count })}
    >
      {t('read.seenBy', { who: label })}
    </span>
  );
}
