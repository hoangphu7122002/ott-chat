import { useEffect, useId, useRef } from 'react';
import { SHORTCUTS } from '@admin/modules/moderation/model/shortcuts';
import type { ShortcutAction } from '@admin/modules/moderation/model/shortcuts';
import { useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';

const LABEL: Record<Exclude<ShortcutAction, 'help'>, MessageKey> = {
  approve: 'moderation.approve',
  reject: 'moderation.reject',
  next: 'moderation.help.next',
  prev: 'moderation.help.prev',
  select: 'moderation.help.select',
  details: 'moderation.help.details',
  undo: 'moderation.help.undo',
  clear: 'moderation.help.clear',
};

/**
 * The "?" button and the list of keyboard shortcuts it opens. Controlled, so the
 * `?` key can open it too. Closes on Escape and on a press outside it.
 */
export function ShortcutHelp({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false);
    };
    const onPress = (event: PointerEvent) => {
      if (root.current !== null && !root.current.contains(event.target as Node)) onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPress);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPress);
    };
  }, [open, onOpenChange]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t('moderation.help.button')}
        title={t('moderation.help.button')}
        onClick={() => onOpenChange(!open)}
        className="flex h-9 w-9 items-center justify-center rounded-pill border border-hairline text-sm font-semibold hover:bg-surface-hover pointer-coarse:h-11 pointer-coarse:w-11"
      >
        ?
      </button>
      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={t('moderation.help.title')}
          className="absolute right-0 z-10 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-panel border border-hairline bg-panel-bg p-4 shadow-popover"
        >
          <h2 className="mb-2 text-sm font-semibold">{t('moderation.help.title')}</h2>
          <dl className="space-y-1.5 text-sm">
            {SHORTCUTS.map(({ action, keys }) => (
              <div key={action} className="flex items-baseline justify-between gap-3">
                <dt className="text-text-secondary">{t(LABEL[action as Exclude<ShortcutAction, 'help'>])}</dt>
                <dd className="flex shrink-0 gap-1">
                  {keys.map((key) => (
                    <kbd
                      key={key}
                      className="min-w-6 rounded-field border border-hairline bg-surface-hover px-1.5 text-center text-xs font-medium"
                    >
                      {key}
                    </kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-text-muted">{t('moderation.help.note')}</p>
        </div>
      )}
    </div>
  );
}
