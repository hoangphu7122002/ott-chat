import type { ChatMessage } from '@web/modules/chat/model/types';
import { useReplyQuote } from '@web/modules/chat/hooks/useReplyQuote';
import { useI18n } from '@web/shared/i18n';
import { useJumpStore } from '@web/stores/jumpStore';
import type { ReplyToDto } from '@chat/contract/api/message';

/**
 * The small quoted block at the top of a reply bubble (FR-5.7): who said it and
 * one or two lines of what, or "Message retracted" / "Photo" / "unavailable".
 *
 * Clicking it hands the original's `seq` to `jumpStore`, which
 * `useJumpToMessage` (already mounted by the thread for search-in-conversation)
 * turns into scroll-and-highlight — walking history back into the one message
 * list when the original is not loaded. Nothing here fetches or scrolls.
 *
 * Draws nothing for a message that is not a reply, or a retracted reply (the
 * server drops the quote with the content).
 */
export function ReplyQuote({ message }: { readonly message: ChatMessage }) {
  const replyTo =
    message.status === 'sent' && message.retractedAt !== undefined ? undefined : message.replyTo;
  if (replyTo === undefined) return null;
  return <Quote conversationId={message.conversationId} replyTo={replyTo} />;
}

function Quote({
  conversationId,
  replyTo,
}: {
  readonly conversationId: string;
  readonly replyTo: ReplyToDto;
}) {
  const { t } = useI18n();
  const { quote, name, line, italic } = useReplyQuote(conversationId, replyTo);
  const requestJump = useJumpStore((state) => state.request);

  const content = (
    <>
      <span className="ellipsis block text-xs font-semibold">{name}</span>
      {/* Two lines at most; the text is already one flattened paragraph. */}
      <span className={`line-clamp-2 block text-xs break-words opacity-90 ${italic ? 'italic' : ''}`}>
        {line}
      </span>
    </>
  );
  const shape =
    'mb-1 block w-full min-w-0 rounded-field border-l-2 border-current/50 bg-black/10 px-2 py-1 text-left';

  if (!quote.jumpable || quote.seq === null) {
    return (
      <div data-reply-quote="true" className={shape}>
        {content}
      </div>
    );
  }
  const seq = quote.seq;
  return (
    <button
      type="button"
      data-reply-quote="true"
      aria-label={t('reply.jump', { name })}
      onClick={() => requestJump(conversationId, seq)}
      className={`${shape} hover:bg-black/15`}
    >
      {content}
    </button>
  );
}
