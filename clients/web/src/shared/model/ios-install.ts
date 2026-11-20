import type { KeyValueStorage } from './open-in-app';

/**
 * "Add to Home Screen" on iPhone (D-188). iOS has no install prompt: a PWA is
 * installed by hand from Safari's Share sheet, so the app has to say how.
 * Pure (ADR-007 §1): the user agent, touch points, display mode and `Storage`
 * are passed in. No React, no DOM, no clock.
 */

/** An iPhone, iPod or iPad. iPadOS 13+ sends a Mac user agent; only a touch screen gives it away. */
export function isIosDevice(userAgent: string, maxTouchPoints = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

/**
 * Third-party iOS browsers and in-app web views. Chrome, Firefox, Edge, Opera and
 * Google's app put their own token in the user agent; Facebook, Instagram, Line,
 * Zalo and WeChat open links in a web view that has no Share sheet to install from.
 */
const NOT_SAFARI =
  /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|FBAN|FBAV|FB_IAB|FBIOS|Instagram|\bLine\/|Zalo|MicroMessenger|Messenger/i;

/** Safari itself on iOS: an iOS device, the `Safari/` token, and none of the browsers above. */
export function isIosSafari(userAgent: string, maxTouchPoints = 0): boolean {
  return isIosDevice(userAgent, maxTouchPoints) && /Safari\//.test(userAgent) && !NOT_SAFARI.test(userAgent);
}

export interface InstallEnvironment {
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  /** `navigator.standalone === true` or `(display-mode: standalone)` matches: already on the Home Screen. */
  readonly standalone: boolean;
  /** Inside the Capacitor shell (`isNativeApp()`). */
  readonly native: boolean;
}

/** Whether the install guide applies at all: iOS Safari, in a tab, not the native shell. Never Android or desktop. */
export function canInstallToHomeScreen(env: InstallEnvironment): boolean {
  return !env.native && !env.standalone && isIosSafari(env.userAgent, env.maxTouchPoints);
}

const DISMISSED_AT_KEY = 'ott.iosInstall.dismissedAt';

/** "Not now" is honoured for this long, then the banner may return once. The Settings row never goes away. */
export const IOS_INSTALL_RESHOW_MS = 14 * 24 * 60 * 60 * 1000;

/** The banner was dismissed less than `IOS_INSTALL_RESHOW_MS` ago. Never throws: storage can be blocked. */
export function isIosInstallDismissed(storage: KeyValueStorage | null, now: number): boolean {
  try {
    const stored = storage?.getItem(DISMISSED_AT_KEY) ?? null;
    if (stored === null) return false;
    const at = Number(stored);
    if (!Number.isFinite(at)) return false;
    // A stored time in the future (clock changed) must not hide the banner for good.
    return at <= now && now - at < IOS_INSTALL_RESHOW_MS;
  } catch {
    return false;
  }
}

export function dismissIosInstall(storage: KeyValueStorage | null, now: number): void {
  try {
    storage?.setItem(DISMISSED_AT_KEY, String(now));
  } catch {
    /* blocked storage: the banner simply returns next visit */
  }
}

/** The banner, as opposed to the Settings row: applicable and not recently dismissed. */
export function shouldShowIosInstallBanner(
  env: InstallEnvironment,
  storage: KeyValueStorage | null,
  now: number,
): boolean {
  return canInstallToHomeScreen(env) && !isIosInstallDismissed(storage, now);
}
