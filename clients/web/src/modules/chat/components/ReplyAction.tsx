import { canReplyTo } from '@web/modules/chat/model/reply-quote';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useI18n } from '@web/shared/i18n';
import { useReplyStore } from '@web/stores/replyStore';

/** Starts a reply and puts the caret in the composer, so typing can begin at once. */
export function startReply(conversationId: string, messageId: string): void {
  useReplyStore.getState().setReply(conversationId, messageId);
  // After the quote bar has rendered: it changes the composer's height, not its identity.
  requestAnimationFrame(() => document.getElementById('thread-composer')?.focus());
}

/**
 * The desktop reply control (FR-5.7): a small button that fades in beside the
 * reaction trigger on hover or keyboard focus of the message row, with the same
 * `group/msg` visibility rule. Touch reaches the same action through the
 * long-press menu (`MessageFooter`), so this is out of the tab order like the
 * reaction trigger — ↑/↓ then Enter opens the menu, which has "Reply".
 */
export function ReplyAction({
  message,
  placement,
}: {
  readonly message: ChatMessage;
  /** Position classes, chosen by `MessageFooter` which knows where the reaction trigger sits. */
  readonly placement: string;
}) {
  const { t } = useI18n();
  if (!canReplyTo(message)) return null;

  return (
    <button
      type="button"
      onClick={() => startReply(message.conversationId, message.id)}
      aria-label={t('reply.actionLabel')}
      title={t('reply.action')}
      tabIndex={-1}
      className={`tap-target absolute z-10 inline-flex items-center justify-center opacity-0 transition-opacity [@media(hover:none)]:pointer-events-none group-hover:opacity-100 group-focus-within/msg:opacity-100 focus-visible:opacity-100 ${placement}`}
    >
      <span className="inline-flex size-7 items-center justify-center rounded-pill bg-panel-bg text-text-muted shadow-popover ring-1 ring-hairline">
        <ReplyIcon />
      </span>
    </button>
  );
}

export function ReplyIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M8.5 5 3.5 9.5l5 4.5M3.5 9.5H12a4.5 4.5 0 0 1 4.5 4.5v1"
      />
    </svg>
  );
}
