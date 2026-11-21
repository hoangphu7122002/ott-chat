import { useEffect, useId } from 'react';
import { usePushStore } from '@web/modules/push/stores/pushStore';
import { useI18n } from '@web/shared/i18n';

/**
 * Settings, "Push notifications" (FR-8.5, D-189): one switch, saved on the tap, drawn only inside the
 * installed Android app. Says what state it is in, and when Android has been told no it says where to
 * change that instead of offering a switch that cannot work (the app cannot re-ask a refusal).
 */
export function PushNotificationsRow() {
  const { t } = useI18n();
  const id = useId();
  const refresh = usePushStore((s) => s.refresh);
  const setEnabled = usePushStore((s) => s.setEnabled);
  const busy = usePushStore((s) => s.busy);
  const view = usePushStore((s) => s.view());

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (view === 'unavailable') return null;
  const checked = view === 'on';
  const blocked = view === 'blocked';
  const status =
    view === 'on'
      ? t('push.row.on')
      : blocked
        ? t('push.row.blocked')
        : view === 'off'
          ? t('push.row.off')
          : null;

  return (
    <div className="flex min-w-0 items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <span id={`${id}-label`} className="text-sm font-medium text-text-primary">
          {t('push.row.title')}
        </span>
        <p id={`${id}-hint`} className="mt-0.5 text-xs text-text-secondary">
          {t('push.row.hint')}
        </p>
        {status !== null && (
          <p role="status" className={`mt-0.5 text-xs ${blocked ? 'text-danger' : 'text-text-secondary'}`}>
            {status}
          </p>
        )}
        {blocked && <p className="mt-0.5 text-xs text-text-secondary">{t('push.row.blockedHelp')}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-disabled={busy || blocked || view === 'loading'}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        onClick={() => {
          if (!busy && !blocked && view !== 'loading') void setEnabled(!checked);
        }}
        className={`tap-area relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors aria-disabled:opacity-60 ${
          checked ? 'bg-accent' : 'bg-surface-hover'
        }`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
            checked ? 'start-[1.375rem]' : 'start-0.5'
          }`}
        />
      </button>
    </div>
  );
}
