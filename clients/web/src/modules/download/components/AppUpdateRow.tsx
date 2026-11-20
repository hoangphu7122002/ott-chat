import { useEffect } from 'react';
import { useAppUpdateStore } from '@web/modules/download/stores/appUpdateStore';
import { useI18n } from '@web/shared/i18n';

const rowClass = 'flex min-w-0 flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0';

/**
 * The settings row of the in-app updater: the installed version and a manual
 * "Check for updates". A manual check ignores an earlier "Later"; when it finds
 * a newer APK the banner at the top of the shell takes over (D-186). Only
 * rendered inside the installed app.
 */
export function AppUpdateRow() {
  const { t } = useI18n();
  const installed = useAppUpdateStore((s) => s.installed);
  const check = useAppUpdateStore((s) => s.check);
  const update = useAppUpdateStore((s) => s.update);
  const loadInstalled = useAppUpdateStore((s) => s.loadInstalled);
  const checkForUpdate = useAppUpdateStore((s) => s.checkForUpdate);
  useEffect(() => {
    void loadInstalled();
  }, [loadInstalled]);

  const checking = check === 'checking';
  const status =
    check === 'upToDate'
      ? t('update.row.upToDate')
      : check === 'failed'
        ? t('update.row.failed')
        : check === 'available' && update.kind !== 'idle'
          ? t('update.banner.text', { version: update.info.version })
          : null;

  return (
    <div className={rowClass}>
      <div className="min-w-0">
        <span className="block text-sm font-medium text-text-primary">{t('update.row.title')}</span>
        {installed && (
          <span className="block text-sm text-text-secondary">
            {t('update.row.installed', { version: installed.versionName })}
          </span>
        )}
        {status !== null && (
          <span
            role="status"
            className={`block text-sm ${check === 'failed' ? 'text-danger' : 'text-text-secondary'}`}
          >
            {status}
          </span>
        )}
      </div>
      <button
        type="button"
        aria-disabled={checking}
        onClick={() => {
          if (!checking) void checkForUpdate({ force: true });
        }}
        className="tap-target inline-flex items-center justify-center rounded-field border border-hairline px-4 text-sm font-medium text-text-primary hover:bg-accent-soft aria-disabled:cursor-wait aria-disabled:opacity-60"
      >
        {checking ? t('update.row.checking') : t('update.row.check')}
      </button>
    </div>
  );
}
