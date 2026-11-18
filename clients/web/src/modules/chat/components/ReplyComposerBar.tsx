import { useReplyQuote } from '@web/modules/chat/hooks/useReplyQuote';
import { pointerTo } from '@web/modules/chat/model/reply-quote';
import { useI18n } from '@web/shared/i18n';

/**
 * The bar above the composer while a reply is being written (FR-5.7): "Replying
 * to <name>", the same one or two lines the bubble will quote, and ✕ to cancel.
 * Escape cancels too — `Composer` handles that key, because focus is in its
 * text box when this is on screen.
 */
export function ReplyComposerBar({
  conversationId,
  messageId,
  onCancel,
}: {
  readonly conversationId: string;
  readonly messageId: string;
  readonly onCancel: () => void;
}) {
  const { t } = useI18n();
  const { name, line, italic } = useReplyQuote(conversationId, pointerTo(messageId));

  return (
    <div className="px-pane-x pt-2" data-reply-bar="true">
      <div className="flex items-center gap-2 rounded-panel border-l-2 border-accent bg-surface-hover py-1.5 pr-1 pl-3">
        <div className="min-w-0 flex-1">
          <p className="ellipsis text-xs font-semibold text-text-primary">
            {t('reply.replyingTo', { name })}
          </p>
          <p className={`line-clamp-2 text-xs break-words text-text-secondary ${italic ? 'italic' : ''}`}>
            {line}
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label={t('reply.cancel')}
          title={t('reply.cancel')}
          className="tap-target flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-hairline hover:text-text-primary"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 fill-none stroke-current stroke-2">
            <path strokeLinecap="round" d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
    </div>
  );
}
