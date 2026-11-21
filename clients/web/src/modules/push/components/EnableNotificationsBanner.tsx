import { useEffect, useState } from 'react';
import {
  enableBannerChannel,
  readEnableBannerDismissedAt,
  rememberEnableBannerDismissed,
} from '@web/modules/push/model/enableBanner';
import { browserPush } from '@web/modules/push/services/webPushBrowser';
import { usePushStore } from '@web/modules/push/stores/pushStore';
import { useWebPushStore } from '@web/modules/push/stores/webPushStore';
import { useI18n } from '@web/shared/i18n';
import type { KeyValueStorage } from '@web/shared/model/open-in-app';

function localStorageOrNull(): KeyValueStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * "Enable notifications?" in flow above the panes (FR-8.6, D-192), mounted in the signed-in shell so a
 * person need not dig into Profile. "Turn on" calls the same store action as the Settings switch
 * (`setEnabled(true)`, straight from the tap), so the permission prompt, subscription and
 * `POST /devices` are one flow. Gone after it succeeds or the browser refuses; "Not now" hides it for a week.
 */
export function EnableNotificationsBanner() {
  const { t } = useI18n();
  const [dismissedAt, setDismissedAt] = useState(() => readEnableBannerDismissedAt(localStorageOrNull()));
  const refreshWeb = useWebPushStore((s) => s.refresh);
  const setWebEnabled = useWebPushStore((s) => s.setEnabled);
  const webBusy = useWebPushStore((s) => s.busy);
  const webView = useWebPushStore((s) => s.view());
  const refreshAndroid = usePushStore((s) => s.refresh);
  const setAndroidEnabled = usePushStore((s) => s.setEnabled);
  const androidBusy = usePushStore((s) => s.busy);
  const androidView = usePushStore((s) => s.view());
  const androidPermission = usePushStore((s) => s.permission);

  useEffect(() => {
    void refreshWeb();
    void refreshAndroid();
  }, [refreshWeb, refreshAndroid]);

  // Read fresh on every render: a switch elsewhere re-renders this through the store state it changes.
  const channel = enableBannerChannel({
    web: webView,
    webPermission: browserPush.env().permission,
    android: androidView,
    androidPermission,
    dismissedAt,
    now: Date.now(),
  });
  if (channel === null) return null;
  const busy = channel === 'webpush' ? webBusy : androidBusy;

  return (
    <div
      role="region"
      aria-label={t('pushBanner.text')}
      data-testid="enable-notifications-banner"
      className="flex shrink-0 items-center gap-2 border-b border-hairline bg-accent-soft px-3 py-1.5 text-sm"
    >
      <span className="min-w-0 flex-1 font-medium text-text-primary">{t('pushBanner.text')}</span>
      <button
        type="button"
        aria-disabled={busy}
        onClick={() => {
          // Straight from the tap into the store: the permission prompt must open inside this handler.
          if (busy) return;
          if (channel === 'webpush') void setWebEnabled(true);
          else void setAndroidEnabled(true);
        }}
        className="tap-area shrink-0 rounded-field bg-accent px-3 py-1 text-sm font-semibold text-accent-contrast hover:bg-accent-strong aria-disabled:opacity-60"
      >
        {t('pushBanner.turnOn')}
      </button>
      <button
        type="button"
        onClick={() => {
          const now = Date.now();
          rememberEnableBannerDismissed(localStorageOrNull(), now);
          setDismissedAt(now);
        }}
        className="tap-area shrink-0 text-sm text-text-secondary hover:text-text-primary"
      >
        {t('pushBanner.notNow')}
      </button>
    </div>
  );
}
