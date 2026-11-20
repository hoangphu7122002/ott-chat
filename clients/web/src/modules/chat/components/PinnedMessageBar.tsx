import { useJumpStore } from '@web/stores/jumpStore';
import { usePinnedMessage } from '@web/modules/chat/hooks/usePinnedMessage';
import { pinPreview } from '@web/modules/chat/model/message-actions';
import { useI18n } from '@web/shared/i18n';

/**
 * The pinned message, as a bar between the thread header and the thread
 * (FR-5.11, D-144). Renders nothing at all while nothing is pinned — no empty
 * strip, no layout shift on a thread that never uses the feature.
 *
 * Two controls, both real 44px targets: the bar itself, which scrolls the
 * thread to the message (the same `jumpStore` search results use — walking
 * back through history if it is not loaded yet), and **Unpin** at its end. Any
 * member may unpin, so the control is always there; the server is what refuses.
 *
 * `role="region"` with a name, so a screen reader can land on it directly; it
 * is not a live region — a pin changing is already announced by the system
 * line the thread appends.
 */
export function PinnedMessageBar({ conversationId }: { readonly conversationId: string }) {
  const { t, text } = useI18n();
  const { pinned, unpin, unpinning, error } = usePinnedMessage(conversationId);
  if (pinned === null) return null;

  const preview = pinPreview(pinned);
  const previewText =
    preview.kind === 'text'
      ? preview.text
      : preview.kind === 'poll'
        ? `${t(preview.key)}: ${preview.text}`
        : t(preview.key);

  return (
    <section
      aria-label={t('pin.bar.label')}
      className="flex shrink-0 items-center border-b border-hairline bg-panel-bg"
      data-testid="pinned-bar"
    >
      <button
        type="button"
        onClick={() => useJumpStore.getState().request(conversationId, pinned.seq)}
        aria-label={t('pin.bar.goTo', { text: previewText })}
        className="flex min-h-tap min-w-0 flex-1 items-center gap-3 px-pane-x py-1.5 text-left hover:bg-surface-hover"
      >
        <PinIcon />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="ellipsis text-xs font-semibold text-accent">
            {pinned.senderDisplayName === null
              ? t('pin.bar.label')
              : t('pin.bar.from', { name: pinned.senderDisplayName })}
          </span>
          <span className="ellipsis text-[13px] text-text-secondary">{previewText}</span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => void unpin()}
        disabled={unpinning}
        aria-label={t('pin.bar.unpin')}
        title={t('pin.bar.unpin')}
        className="tap-target mr-1 flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover disabled:opacity-50"
      >
        <CloseIcon />
      </button>
      {error !== null && (
        <p role="alert" className="sr-only">
          {text(error)}
        </p>
      )}
    </section>
  );
}

/** Inline, because the brief forbids an icon package. */
function PinIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="size-4 shrink-0 text-accent"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7.5 3h5l-.8 4.2L14.5 10H5.5l2.8-2.8L7.5 3ZM10 10v7" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path strokeLinecap="round" d="M5 5l10 10M15 5 5 15" />
    </svg>
  );
}
