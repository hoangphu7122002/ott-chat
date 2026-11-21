import { useEffect, useId } from 'react';
import { useWebPushStore } from '@web/modules/push/stores/webPushStore';
import type { WebPushView } from '@web/modules/push/model/webPush';
import { useI18n } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';

const STATUS_KEY: Partial<Record<WebPushView, MessageKey>> = {
  on: 'webpush.status.on',
  off: 'webpush.status.off',
  failed: 'webpush.status.failed',
  denied: 'webpush.status.denied',
  'needs-install': 'webpush.status.needsInstall',
};

/**
 * Settings, "Push notifications" for the web (FR-8.6, D-191), drawn right under the tab-level
 * "Desktop and background notifications" row (D-190) so notifications are one area: that one is for
 * an app that is running in the background, this one for an app that is closed.
 *
 * - On an iPhone tab there is nothing to tap: iOS gives push to the Home Screen app only, so the row
 *   says to add it first (the install guide row above does the walking-through).
 * - The permission prompt opens **on the tap and never on load**. A browser that already said no gets
 *   an inert switch and words that say where to change it: the page cannot ask again.
 * - Hidden in the Android app (FCM, `PushNotificationsRow`), in a build without the VAPID key, and
 *   in a browser with no push at all: no switch that cannot work.
 */
export function WebPushRow({ className }: { readonly className: string }) {
  const { t } = useI18n();
  const id = useId();
  const refresh = useWebPushStore((s) => s.refresh);
  const setEnabled = useWebPushStore((s) => s.setEnabled);
  const busy = useWebPushStore((s) => s.busy);
  const view = useWebPushStore((s) => s.view());

  useEffect(() => {
    void refresh();
    // The person may have changed the permission in browser settings while the page sat open.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [refresh]);

  if (view === 'hidden') return null;

  const checked = view === 'on';
  const inert = view === 'needs-install' || view === 'denied' || view === 'loading';
  const statusKey = STATUS_KEY[view];
  const warn = view === 'denied' || view === 'failed';

  return (
    <div className={className} data-testid="web-push-row">
      <div className="min-w-0 flex-1">
        <span id={`${id}-label`} className="block text-sm font-medium text-text-primary">
          {t('webpush.row.title')}
        </span>
        <p id={`${id}-hint`} className="mt-0.5 text-xs text-text-secondary">
          {t('webpush.row.hint')}
        </p>
        {statusKey !== undefined && (
          <p
            id={`${id}-status`}
            data-status={view}
            role="status"
            className={`mt-0.5 text-xs ${warn ? 'text-danger' : 'text-text-secondary'}`}
          >
            {t(statusKey)}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-disabled={busy || inert}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint ${id}-status`}
        onClick={() => {
          // Straight from the tap into the store: the permission prompt must open inside this handler.
          if (!busy && !inert) void setEnabled(!checked);
        }}
        className={`tap-area relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors aria-disabled:opacity-50 ${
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
