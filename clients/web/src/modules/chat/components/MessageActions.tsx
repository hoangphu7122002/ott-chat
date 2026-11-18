import { useCallback, useEffect, useRef, useState } from 'react';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { useI18n } from '@web/shared/i18n';
import { useMessageActionsStore } from '@web/stores/messageActionsStore';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { useRefreshGroup } from '@web/modules/chat/hooks/useGroupAdmin';
import { canCopyText, canForward, canPin } from '@web/modules/chat/model/message-actions';
import type { ChatMessage } from '@web/modules/chat/model/types';

const ITEM =
  'flex h-tap items-center gap-2 rounded-field px-3 text-left text-sm font-medium text-text-primary hover:bg-surface-hover disabled:opacity-60 panes:h-9';

/** How long "Copied" stays up before the popover closes. Long enough to read, short enough not to be in the way. */
const COPIED_MS = 700;

/**
 * Copy, forward and pin for one message — rows in the message action popover
 * `MessageFooter` owns (D-144). A separate component so the footer takes one
 * line of this and nothing else: its popover is where reactions, translate and
 * retract already live.
 *
 * - **Copy** puts the text on the clipboard. Only for a message with text; the
 *   clipboard API can refuse (permissions, insecure origin), and then the row
 *   says so rather than claiming it worked.
 * - **Forward** opens the picker (`ForwardDialog`, mounted once by the thread).
 * - **Pin / Unpin** — Pin on any standing message, Unpin on the one that is
 *   pinned. Any member may; a refusal from the server is shown inline.
 *
 * Renders nothing for a message none of these apply to (a retraction).
 */
export function MessageActions({
  message,
  onDone,
}: {
  readonly message: ChatMessage;
  /** Closes the popover. */
  readonly onDone: () => void;
}) {
  const { t, text } = useI18n();
  const chatService = useChatService();
  const refresh = useRefreshGroup();
  const openForward = useMessageActionsStore((state) => state.openForward);
  const pinnedId = useMessageActionsStore((state) =>
    message.status === 'sent' ? (state.pinnedByConversation[message.conversationId] ?? null) : null,
  );
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FailureText | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(async () => {
    if (!canCopyText(message)) return;
    let result: 'done' | 'failed' = 'done';
    try {
      await navigator.clipboard.writeText(message.body);
    } catch {
      result = 'failed';
    }
    setCopied(result);
    if (result === 'done') timer.current = setTimeout(onDone, COPIED_MS);
  }, [message, onDone]);

  const togglePin = useCallback(async () => {
    if (!canPin(message)) return;
    setBusy(true);
    setError(null);
    const isPinned = pinnedId === message.id;
    const result = isPinned
      ? await chatService.unpinMessage(message.conversationId)
      : await chatService.pinMessage(message.conversationId, message.id);
    setBusy(false);
    if (!result.ok) {
      setError(apiErrorText(result.error));
      return;
    }
    // The thread shows the line this just wrote now, not after a socket round trip.
    await refresh(message.conversationId, { withMessages: true });
    onDone();
  }, [chatService, message, onDone, pinnedId, refresh]);

  const showCopy = canCopyText(message);
  const showForward = canForward(message);
  const showPin = canPin(message);
  if (!showCopy && !showForward && !showPin) return null;

  return (
    <div className="mt-1 flex flex-col border-t border-hairline pt-1">
      {showCopy && (
        <button type="button" onClick={() => void copy()} className={ITEM}>
          <CopyIcon />
          <span aria-live="polite">
            {copied === 'done' ? t('msg.copied') : copied === 'failed' ? t('msg.copyFailed') : t('msg.copy')}
          </span>
        </button>
      )}
      {showForward && (
        <button
          type="button"
          onClick={() => {
            openForward(message);
            onDone();
          }}
          className={ITEM}
        >
          <ForwardIcon />
          <span>{t('msg.forward')}</span>
        </button>
      )}
      {showPin && (
        <button type="button" onClick={() => void togglePin()} disabled={busy} className={ITEM}>
          <PinIcon />
          <span>{pinnedId === message.id ? t('msg.unpin') : t('msg.pin')}</span>
        </button>
      )}
      {error !== null && (
        <p role="alert" className="px-3 py-1 text-xs text-danger">
          {text(error)}
        </p>
      )}
    </div>
  );
}

const ICON = {
  viewBox: '0 0 20 20',
  className: 'size-4 shrink-0 text-text-secondary',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  'aria-hidden': true,
} as const;

function CopyIcon() {
  return (
    <svg {...ICON}>
      <rect x="7" y="7" width="9" height="9" rx="1.5" />
      <path
        strokeLinecap="round"
        d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7"
      />
    </svg>
  );
}

function ForwardIcon() {
  return (
    <svg {...ICON}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4l5 5-5 5M17 9H8a4 4 0 0 0-4 4v2" />
    </svg>
  );
}

function PinIcon() {
  return (
    <svg {...ICON}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M7.5 3h5l-.8 4.2L14.5 10H5.5l2.8-2.8L7.5 3ZM10 10v7"
      />
    </svg>
  );
}
