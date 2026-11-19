import { useState } from 'react';
import { DOWNLOAD_PAGE_PATH, detectPlatform } from '@web/modules/download/model/apkInfo';
import { useApkInfo } from '@web/modules/download/hooks/useApkInfo';
import { isNativeApp } from '@web/shared/platform';
import { useI18n } from '@web/shared/i18n';

const DISMISSED_KEY = 'ott.download.bannerDismissed';

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    window.localStorage.setItem(DISMISSED_KEY, '1');
  } catch {
    /* private mode: the banner simply returns next visit */
  }
}

/**
 * A dismissible one-line prompt, shown only to an Android phone on the mobile
 * web, and only when an APK is published. Never inside the installed app.
 * Whether the app is already installed is not knowable from a web page without
 * a manifest `related_applications` entry, so "dismiss" is the only way out.
 */
export function AndroidBanner() {
  const { t } = useI18n();
  const eligible =
    !isNativeApp() && detectPlatform(navigator.userAgent, navigator.maxTouchPoints) === 'android';
  const [dismissed, setDismissed] = useState(readDismissed);
  const info = useApkInfo(eligible && !dismissed);
  if (!eligible || dismissed || !info) return null;
  return (
    <div className="flex items-center justify-between gap-3 rounded-panel border border-hairline bg-accent-soft px-4 py-2 text-sm">
      <a
        href={DOWNLOAD_PAGE_PATH}
        className="tap-area font-medium text-accent-fg underline underline-offset-2"
      >
        {t('download.banner.text')}
      </a>
      <button
        type="button"
        onClick={() => {
          writeDismissed();
          setDismissed(true);
        }}
        className="tap-area text-text-secondary hover:text-text-primary"
      >
        {t('download.banner.dismiss')}
      </button>
    </div>
  );
}
