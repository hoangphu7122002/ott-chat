import { useEffect } from 'react';
import { UPDATE_ERROR_KEYS } from '@web/modules/download/model/appUpdate';
import { useAppUpdateStore } from '@web/modules/download/stores/appUpdateStore';
import { isNativeApp } from '@web/shared/platform';
import { useI18n } from '@web/shared/i18n';

const primaryButton =
  'tap-area shrink-0 rounded-field bg-accent px-4 py-1.5 text-sm font-semibold text-accent-contrast hover:bg-accent-strong';
const quietButton = 'tap-area shrink-0 text-sm text-text-secondary hover:text-text-primary';

/**
 * Checks at launch and whenever the app comes back to the foreground; the store
 * throttles to once per six hours, so this can call it freely. A no-op outside
 * the installed Android app.
 */
function useAutomaticUpdateCheck(): void {
  const checkForUpdate = useAppUpdateStore((s) => s.checkForUpdate);
  useEffect(() => {
    if (!isNativeApp()) return;
    void checkForUpdate();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkForUpdate();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [checkForUpdate]);
}

/**
 * "Update 1.0.x available" with Update and Later, in flow above the panes like
 * `ConnectionBanner`. The same strip carries the rest of the flow: progress,
 * the one-time "allow installs" explanation, the system-installer hand-off and
 * an error with Retry. Renders nothing outside the installed app (D-186).
 */
export function AppUpdateBanner() {
  useAutomaticUpdateCheck();
  const { t } = useI18n();
  const update = useAppUpdateStore((s) => s.update);
  const startUpdate = useAppUpdateStore((s) => s.startUpdate);
  const dismissUpdate = useAppUpdateStore((s) => s.dismissUpdate);
  if (update.kind === 'idle') return null;

  const title = t('update.banner.text', { version: update.info.version });
  let detail: string | null = null;
  let actions = (
    <>
      <button type="button" onClick={dismissUpdate} className={quietButton}>
        {t('update.later')}
      </button>
      <button type="button" onClick={() => void startUpdate()} className={primaryButton}>
        {t('update.action')}
      </button>
    </>
  );

  switch (update.kind) {
    case 'available':
      break;
    case 'downloading':
      detail =
        update.percent === null
          ? t('update.downloading')
          : t('update.downloadingPercent', { percent: update.percent });
      actions = <></>;
      break;
    case 'needsPermission':
      detail = t('update.permission.body');
      actions = (
        <>
          <button type="button" onClick={dismissUpdate} className={quietButton}>
            {t('update.later')}
          </button>
          <button type="button" onClick={() => void startUpdate()} className={primaryButton}>
            {t('update.permission.continue')}
          </button>
        </>
      );
      break;
    case 'installerOpened':
      detail = t('update.installerOpened');
      actions = (
        <>
          <button type="button" onClick={dismissUpdate} className={quietButton}>
            {t('update.later')}
          </button>
          <button type="button" onClick={() => void startUpdate()} className={primaryButton}>
            {t('update.retry')}
          </button>
        </>
      );
      break;
    case 'error':
      detail = t(UPDATE_ERROR_KEYS[update.error]);
      actions = (
        <>
          <button type="button" onClick={dismissUpdate} className={quietButton}>
            {t('update.later')}
          </button>
          <button type="button" onClick={() => void startUpdate()} className={primaryButton}>
            {t('update.retry')}
          </button>
        </>
      );
      break;
  }

  return (
    <div role="status" aria-live="polite" className="shrink-0 px-pane-x py-2">
      <div className="space-y-2 rounded-panel border border-hairline bg-accent-soft px-4 py-2">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium text-text-primary">{title}</p>
            {detail !== null && (
              <p className={update.kind === 'error' ? 'text-danger' : 'text-text-secondary'}>{detail}</p>
            )}
          </div>
          <div className="flex items-center gap-2">{actions}</div>
        </div>
        {update.kind === 'downloading' && (
          <div
            role="progressbar"
            aria-label={title}
            aria-valuemin={0}
            aria-valuemax={100}
            {...(update.percent === null ? {} : { 'aria-valuenow': update.percent })}
            className="h-1.5 overflow-hidden rounded-full bg-hairline"
          >
            <div
              className="h-full bg-accent transition-[width]"
              style={{ width: `${update.percent ?? 0}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
