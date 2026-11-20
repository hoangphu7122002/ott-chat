import type { ApkInfo } from '@web/modules/download/model/apkInfo';
import type { MessageKey } from '@web/shared/i18n';

/**
 * The installed Android app's "update available" decisions (D-186). No I/O, no
 * React: `appUpdateService` reads the clock, storage and the network, this file
 * only decides.
 *
 * The comparison is on `versionCode`, never on the version name: it is the one
 * number Android itself compares, and `publish-apk.sh` raises it on every publish.
 */

/** The only origin the app downloads an APK from. The native plugin enforces the same host. */
export const APK_ORIGIN = 'https://chat.phufamily.com';

/** At most one automatic check this often (the first one is at launch). */
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** `version.json` is a few hundred bytes: five seconds is already generous. */
export const CHECK_TIMEOUT_MS = 5_000;

export const LAST_CHECKED_KEY = 'ott.appUpdate.lastCheckedAt';
export const DISMISSED_KEY = 'ott.appUpdate.dismissedCode';

/** `getInfo().build` is the versionCode as a string. `null` for anything that is not a positive integer. */
export function parseVersionCode(build: unknown): number | null {
  const value = typeof build === 'string' && /^\d+$/.test(build) ? Number(build) : build;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

/** A stored number, tolerant of a missing, empty or hand-edited value. */
export function parseStoredNumber(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/** Newer only when both numbers are known and the published one is strictly higher. */
export function isUpdateAvailable(installedCode: number | null, latest: ApkInfo | null): boolean {
  return installedCode !== null && latest !== null && latest.versionCode > installedCode;
}

/**
 * Throttle for the automatic check. A stamp in the future (the clock was set
 * back) counts as "never checked": trusting it would silence checks for as
 * long as the clock was wrong.
 */
export function shouldCheckNow(
  lastCheckedAt: number | null,
  now: number,
  intervalMs: number = CHECK_INTERVAL_MS,
): boolean {
  if (lastCheckedAt === null || lastCheckedAt > now) return true;
  return now - lastCheckedAt >= intervalMs;
}

/** "Later" hides that version and every older one; a newer publish asks again. */
export function isDismissed(dismissedCode: number | null, latest: ApkInfo): boolean {
  return dismissedCode !== null && dismissedCode >= latest.versionCode;
}

/** What to offer: the published APK when it is newer than the installed one and not dismissed. */
export function pendingUpdate(input: {
  installedCode: number | null;
  latest: ApkInfo | null;
  dismissedCode: number | null;
  /** A manual check ignores an earlier "Later". */
  ignoreDismissed?: boolean;
}): ApkInfo | null {
  const { installedCode, latest, dismissedCode, ignoreDismissed = false } = input;
  if (latest === null || !isUpdateAvailable(installedCode, latest)) return null;
  if (!ignoreDismissed && isDismissed(dismissedCode, latest)) return null;
  return latest;
}

export function apkDownloadUrl(info: ApkInfo): string {
  return `${APK_ORIGIN}/download/${info.file}`;
}

/** HTTPS, the site's own origin, a published APK name; no credentials, port, query or fragment. */
export function isTrustedApkUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.origin === APK_ORIGIN &&
      url.username === '' &&
      url.password === '' &&
      url.search === '' &&
      url.hash === '' &&
      /^\/download\/ott-chat-[0-9A-Za-z.-]+\.apk$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

/** Whole percent, or `null` while the total is unknown. */
export function progressPercent(received: number, total: number): number | null {
  if (!Number.isFinite(received) || !Number.isFinite(total) || total <= 0) return null;
  return Math.min(100, Math.max(0, Math.floor((received / total) * 100)));
}

export type UpdateErrorKind = 'integrity' | 'network' | 'storage' | 'unknown';

/** The codes the native plugin rejects with (`ApkUpdatePlugin`), mapped to what the person is told. */
export function classifyInstallError(code: string | undefined): UpdateErrorKind {
  switch (code) {
    case 'SHA256_MISMATCH':
    case 'UNTRUSTED_URL':
      return 'integrity';
    case 'NETWORK':
      return 'network';
    case 'STORAGE':
      return 'storage';
    default:
      return 'unknown';
  }
}

export const UPDATE_ERROR_KEYS: Record<UpdateErrorKind, MessageKey> = {
  integrity: 'update.error.integrity',
  network: 'update.error.network',
  storage: 'update.error.storage',
  unknown: 'update.error.unknown',
};

/** What the banner is showing. `idle` shows nothing. */
export type UpdateState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'available'; readonly info: ApkInfo }
  | { readonly kind: 'needsPermission'; readonly info: ApkInfo }
  | { readonly kind: 'downloading'; readonly info: ApkInfo; readonly percent: number | null }
  | { readonly kind: 'installerOpened'; readonly info: ApkInfo }
  | { readonly kind: 'error'; readonly info: ApkInfo; readonly error: UpdateErrorKind };

export type UpdateEvent =
  | { readonly type: 'found'; readonly info: ApkInfo }
  | { readonly type: 'dismissed' }
  | { readonly type: 'started' }
  | { readonly type: 'permissionNeeded' }
  | { readonly type: 'progress'; readonly percent: number | null }
  | { readonly type: 'installerOpened' }
  | { readonly type: 'failed'; readonly error: UpdateErrorKind };

export const initialUpdateState: UpdateState = { kind: 'idle' };

/**
 * `found` never interrupts an update in progress (a periodic check must not
 * reset a download bar); every other event applies only where it makes sense.
 */
export function updateReducer(state: UpdateState, event: UpdateEvent): UpdateState {
  switch (event.type) {
    case 'found':
      return state.kind === 'idle' || state.kind === 'available'
        ? { kind: 'available', info: event.info }
        : state;
    case 'dismissed':
      return state.kind === 'downloading' ? state : initialUpdateState;
    case 'started':
      return state.kind === 'idle' || state.kind === 'downloading'
        ? state
        : { kind: 'downloading', info: state.info, percent: 0 };
    case 'permissionNeeded':
      return state.kind === 'downloading' ? { kind: 'needsPermission', info: state.info } : state;
    case 'progress':
      return state.kind === 'downloading' ? { ...state, percent: event.percent } : state;
    case 'installerOpened':
      return state.kind === 'downloading' ? { kind: 'installerOpened', info: state.info } : state;
    case 'failed':
      return state.kind === 'downloading' ? { kind: 'error', info: state.info, error: event.error } : state;
  }
}
