import { useState } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { newestOwnSeq, receiptStatus, receiptsFor } from '@web/modules/chat/model/delivery-status';
import { useI18n } from '@web/shared/i18n';
import { isSystemMessage, receiptSeq } from '@web/modules/chat/model/thread-layout';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReadStateStore } from '@web/stores/readStateStore';
import { ReceiptSheet } from './ReceiptSheet';

export interface ReadIndicatorProps {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}

/**
 * The status under your own messages — **Sent, Delivered, Seen** (FR-3.7,
 * D-165) — and, in a group, the way into who is behind it.
 *
 * **Only under your own.** A receipt on someone else's message tells you how
 * many people have read a message you did not send, which is not what the FR
 * asks for and is a small privacy leak besides.
 *
 * **One line per fact, never one per message.** Delivery and read are
 * high-water marks, so if someone has read message #40 they have read #12 too:
 * a line under every message would restate the same fact down the thread. Two
 * lines at most, which is where Messenger and Zalo put them:
 *
 * - **Seen** sits under the newest own message somebody has read (`receiptSeq`).
 *   Direct: "Seen". A group: the existing "Seen by Bình" / "Seen by 3", and
 *   "Seen by all" once every other member has — that is the minimum read mark
 *   reaching the message, `receiptStatus === 'seen'`.
 * - **Sent / Delivered** sits under the newest own message nobody has read yet,
 *   if that is newer than the Seen one. Delivered means *every* other member's
 *   device has stored it (the minimum delivery mark); until then it is Sent.
 *   "Delivered to 3 of 5" is a partial and lives only in the sheet.
 *
 * Both come from the member rows in `model/read-position.ts` and
 * `model/delivery-status.ts`, so there is one definition of each state and the
 * line and the sheet cannot disagree. Renders nothing for a message that is
 * neither: an absent line is quieter than a column of "Sent".
 *
 * **A group's line is a button** that opens `ReceiptSheet`; a direct
 * conversation has one other person, so there is nothing to open. Neither can
 * show *when* — a cursor model cannot give times (see the sheet).
 *
 * Found from `messagesStore` rather than a prop, because the answer is a
 * property of the *thread*, not of this message, and `MessageBubble` has no
 * business learning about read state to pass it down.
 *
 * **Outside the bubble (EVAL D9).** A long reader name used to size the bubble
 * it sat in. `MessageBubble` renders this as a sibling, so the bubble is sized
 * by its text alone; the tone is `--color-text-muted` for that reason, AA on the
 * thread ground. `ellipsis` truncates a long name instead of widening the column,
 * and the aria-label states the fact even when the text is truncated.
 */
/** Above this many readers, "Seen by N" is the more useful sentence. */
const NAMED_READER_LIMIT = 2;

const LINE_CLASS = 'mt-0.5 max-w-full px-1 text-micro leading-snug text-text-muted';

export function ReadIndicator({ message, isMine }: ReadIndicatorProps) {
  const { t } = useI18n();
  const auth = useAuthContext();
  const [open, setOpen] = useState(false);
  const members = useReadStateStore((state) =>
    message.status === 'sent' ? state.membersByConversation[message.conversationId] : undefined,
  );
  const messages = useMessagesStore((state) => state.byConversation[message.conversationId]?.messages);

  // A message still in flight has no `seq`, so nobody can have read it yet.
  // A system line never carries a receipt (C1, plan §4).
  if (!isMine || message.status !== 'sent' || isSystemMessage(message)) return null;
  if (auth.status !== 'signedIn' || members === undefined) return null;

  const callerId = auth.user.id;
  const thread = messages ?? [];
  const { seen, delivered, pending, hidden } = receiptsFor(members, message.seq, callerId);
  const others = seen.length + delivered.length + pending.length;
  if (others === 0) return null;

  const isSeenLine = receiptSeq(thread, members, callerId) === message.seq;
  const isStatusLine = !isSeenLine && newestOwnSeq(thread, callerId) === message.seq;
  if (!isSeenLine && !isStatusLine) return null;

  let text: string;
  let label: string;
  if (isSeenLine) {
    // Direct: the one other person has read it. A group: names for one or two
    // readers, the number past that, "all" once nobody is left. The aria-label
    // is the count at every size — the qa suite reads it.
    // Members with receipts off are not waited for (FR-3.9, D-173).
    const everyone = seen.length === others - hidden.length;
    const names = seen.map((reader) => personName(reader.displayName, t(UNKNOWN_PERSON_KEY))).join(', ');
    text =
      others === 1
        ? t('receipt.seen')
        : everyone && seen.length > NAMED_READER_LIMIT
          ? t('receipt.seenByAll')
          : t('read.seenBy', { who: seen.length <= NAMED_READER_LIMIT ? names : String(seen.length) });
    label = t('read.seenByLabel', { count: seen.length });
  } else {
    const status = receiptStatus(members, message.seq, callerId);
    text = status === 'delivered' ? t('receipt.delivered') : t('receipt.sent');
    label = status === 'delivered' ? t('receipt.deliveredLabel') : t('receipt.sentLabel');
  }

  if (others === 1) {
    return (
      <span className={`ellipsis ${LINE_CLASS}`} title={text} aria-label={label}>
        {text}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        className={`tap-area block ${LINE_CLASS} text-start hover:underline`}
        aria-label={label}
        aria-haspopup="dialog"
        title={`${text} · ${t('receipt.detail')}`}
      >
        <span className="ellipsis block">{text}</span>
      </button>
      {open && (
        <ReceiptSheet
          members={members}
          seq={message.seq}
          callerId={callerId}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
