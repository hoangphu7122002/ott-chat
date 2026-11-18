import { useI18n } from '@web/shared/i18n';

/**
 * The bar above the composer while a message is being edited (FR-5.12): what is
 * happening ("Editing message"), the text being replaced, and ✕ to cancel.
 * Escape cancels too — `Composer` handles that key, because focus is in its
 * text box while this is on screen.
 *
 * Shaped like `ReplyComposerBar` on purpose: the two are the same idea (the next
 * send is *about* an earlier message), and drawing them alike is what tells the
 * user which mode they are in.
 */
export function EditComposerBar({
  original,
  onCancel,
}: {
  /** The message text as it stands now, so the bar shows what the edit replaces. */
  readonly original: string;
  readonly onCancel: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="px-pane-x pt-2" data-edit-bar="true">
      <div className="flex items-center gap-2 rounded-panel border-l-2 border-accent bg-surface-hover py-1.5 pr-1 pl-3">
        <div className="min-w-0 flex-1">
          <p className="ellipsis text-xs font-semibold text-text-primary">{t('edit.bar.title')}</p>
          <p className="line-clamp-2 text-xs break-words text-text-secondary">{original}</p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label={t('edit.bar.cancel')}
          title={t('edit.bar.cancel')}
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
