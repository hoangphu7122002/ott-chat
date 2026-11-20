import { inviteRoutePath, parseInviteLink } from './invite-link';
import type { InviteLink } from './invite-link';

/**
 * "Open in app" and "keep the invite through sign-in" (F1 FR-1.17, F2 FR-2.12).
 * Pure (ADR-007 §1): no React, no DOM, no network. The browser's `Storage` is passed in.
 */

/** The Android applicationId (`clients/mobile/android/app/build.gradle`): what an intent URL names. */
export const ANDROID_APP_ID = 'vn.phufamily.ottchat';

/**
 * Only an Android phone browser can hold the app (iOS is a PWA, a desktop has none).
 * Not inside the native shell, and not inside an Android WebView (`; wv)`), whose
 * intent URLs go nowhere.
 */
export function shouldOfferOpenInApp(userAgent: string, native: boolean): boolean {
  if (native) return false;
  return /Android/i.test(userAgent) && /Mobile/i.test(userAgent) && !/;\s*wv\)/i.test(userAgent);
}

/**
 * Chrome's `intent://` URL: opens the app when it is installed, else goes to
 * `fallbackUrl` (the https page itself). Chrome honours it only from a tap.
 * `intent://add|join/<token>#Intent;scheme=ottchat;package=…;S.browser_fallback_url=…;end`.
 */
export function buildAndroidIntentUrl(link: InviteLink, fallbackUrl: string): string {
  const hostAndPath = inviteRoutePath(link).slice(1);
  return (
    `intent://${hostAndPath}#Intent;scheme=ottchat;package=${ANDROID_APP_ID};` +
    `S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`
  );
}

/** The invite a page path names (`/add/<token>`, `/join/<token>`), or `null`. */
export function inviteFromPath(pathname: string): InviteLink | null {
  return pathname.startsWith('/') ? parseInviteLink(pathname) : null;
}

/** The slice of `Storage` used here; both `localStorage` and `sessionStorage` fit. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const WEB_CHOICE_KEY = 'ott.openInApp.continueOnWeb';
const PENDING_INVITE_KEY = 'ott.pendingInvite';

/** "Continue on web" was chosen before. Never throws: storage can be blocked. */
export function hasChosenWeb(storage: KeyValueStorage | null): boolean {
  try {
    return storage?.getItem(WEB_CHOICE_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberWebChoice(storage: KeyValueStorage | null): void {
  try {
    storage?.setItem(WEB_CHOICE_KEY, '1');
  } catch {
    /* blocked storage: the prompt simply returns next visit */
  }
}

/**
 * Parks the invite a signed-out visitor opened, because sign-in can leave the page
 * (Google redirects away and back to `/`). Only a path that parses as an invite is
 * stored — rebuilt from its token, never the raw string — so what comes back is
 * always a same-origin `/add|join/<token>` and cannot steer anywhere else.
 */
export function rememberPendingInvite(storage: KeyValueStorage | null, pathname: string): void {
  const link = inviteFromPath(pathname);
  if (link === null) return;
  try {
    storage?.setItem(PENDING_INVITE_KEY, inviteRoutePath(link));
  } catch {
    /* blocked storage: the URL itself still carries the invite through a plain sign-in */
  }
}

/** The parked invite path, validated again on the way out, and cleared (used once). */
export function takePendingInvite(storage: KeyValueStorage | null): string | null {
  try {
    const stored = storage?.getItem(PENDING_INVITE_KEY) ?? null;
    storage?.removeItem(PENDING_INVITE_KEY);
    const link = stored === null ? null : inviteFromPath(stored);
    return link === null ? null : inviteRoutePath(link);
  } catch {
    return null;
  }
}
