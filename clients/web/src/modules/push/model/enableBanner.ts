import type { KeyValueStorage } from '@web/shared/model/open-in-app';
import type { SettingsView } from '@web/modules/push/model/push';
import type { WebPushView } from '@web/modules/push/model/webPush';
import type { OsPermission } from '@web/shared/platform';

/**
 * D-192 — the "Enable notifications?" banner in the signed-in shell: pure decisions plus the
 * dismissal memory. The switch itself is the Settings switch (`setEnabled(true)` on the same store),
 * so there is one enable flow; this file only decides whether to ask and remembers "Not now".
 */

/** "Not now" comes back after a week; a person who ignored it once may want it later. */
export const ENABLE_BANNER_REOFFER_MS = 7 * 24 * 60 * 60 * 1000;

const DISMISSED_KEY = 'ott.pushBanner.dismissedAt';

/** Which switch the banner's "Turn on" drives, or `null` for no banner. */
export type EnableBannerChannel = 'webpush' | 'fcm';

export interface EnableBannerFacts {
  /** What the Web Push row would show (`hidden` in the Android app, with no VAPID key, or without push). */
  readonly web: WebPushView;
  /** `Notification.permission`, when the API exists. */
  readonly webPermission: NotificationPermission | undefined;
  /** What the Android row would show (`unavailable` outside the app). */
  readonly android: SettingsView;
  readonly androidPermission: OsPermission;
  /** Epoch ms of the last "Not now", or `null`. */
  readonly dismissedAt: number | null;
  readonly now: number;
}

/**
 * Only when the permission is still undecided and nothing is subscribed: never to someone who already
 * said yes (nothing to do) or no (the page cannot ask again, Settings explains). An iPhone tab is
 * `needs-install`, which `IosInstallBanner` already covers, so it is excluded here.
 */
export function enableBannerChannel(facts: EnableBannerFacts): EnableBannerChannel | null {
  if (isDismissed(facts.dismissedAt, facts.now)) return null;
  if (facts.web === 'off' && facts.webPermission === 'default') return 'webpush';
  if (facts.android === 'off' && facts.androidPermission === 'prompt') return 'fcm';
  return null;
}

export function isDismissed(dismissedAt: number | null, now: number): boolean {
  if (dismissedAt === null) return false;
  // A clock set back leaves a "future" stamp: treat it as dismissed now rather than for years.
  return now - dismissedAt < ENABLE_BANNER_REOFFER_MS && now >= dismissedAt;
}

/** Never throws: storage can be blocked. */
export function readEnableBannerDismissedAt(storage: KeyValueStorage | null): number | null {
  try {
    const stored = storage?.getItem(DISMISSED_KEY) ?? null;
    if (stored === null) return null;
    const value = Number(stored);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export function rememberEnableBannerDismissed(storage: KeyValueStorage | null, now: number): void {
  try {
    storage?.setItem(DISMISSED_KEY, String(now));
  } catch {
    /* blocked storage: the banner simply returns next visit */
  }
}
