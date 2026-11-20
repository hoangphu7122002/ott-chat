import { VERSION_JSON_PATH, parseApkInfo } from '@web/modules/download/model/apkInfo';
import type { ApkInfo } from '@web/modules/download/model/apkInfo';
import {
  APK_ORIGIN,
  CHECK_TIMEOUT_MS,
  DISMISSED_KEY,
  LAST_CHECKED_KEY,
  parseStoredNumber,
  parseVersionCode,
} from '@web/modules/download/model/appUpdate';

/**
 * The platform edge of the in-app updater: version.json over native HTTP, the
 * installed build, the throttle and "Later" stamps, and the native `ApkUpdate`
 * plugin (`clients/mobile/android/.../ApkUpdatePlugin.java`). Everything is
 * imported dynamically so a web or PWA bundle never loads a native bridge.
 */

export interface InstalledApp {
  readonly versionCode: number;
  readonly versionName: string;
}

export interface DownloadProgress {
  readonly received: number;
  readonly total: number;
}

/** The slice of the native `ApkUpdate` plugin the store uses. */
export interface ApkUpdatePluginLike {
  canRequestInstall(): Promise<{ granted: boolean }>;
  openInstallSettings(): Promise<void>;
  downloadAndInstall(options: {
    url: string;
    sha256: string;
    sizeBytes: number;
  }): Promise<{ started: boolean }>;
  onProgress(handler: (progress: DownloadProgress) => void): Promise<() => void>;
}

/**
 * The plugin is a Proxy that answers every property, `then` included, so it is
 * wrapped in a plain object before a promise can resolve with it (the same trap
 * `appPlugin.ts` documents for `@capacitor/app`).
 */
export async function loadApkUpdatePlugin(): Promise<ApkUpdatePluginLike> {
  const { registerPlugin } = await import('@capacitor/core');
  interface Raw {
    canRequestInstall(): Promise<{ granted: boolean }>;
    openInstallSettings(): Promise<void>;
    downloadAndInstall(options: {
      url: string;
      sha256: string;
      sizeBytes: number;
    }): Promise<{ started: boolean }>;
    addListener(
      event: 'downloadProgress',
      cb: (progress: DownloadProgress) => void,
    ): Promise<{ remove(): Promise<void> }>;
  }
  const raw = registerPlugin<Raw>('ApkUpdate');
  return {
    canRequestInstall: () => raw.canRequestInstall(),
    openInstallSettings: () => raw.openInstallSettings(),
    downloadAndInstall: (options) => raw.downloadAndInstall(options),
    onProgress: async (handler) => {
      const handle = await raw.addListener('downloadProgress', handler);
      return () => void handle.remove();
    },
  };
}

export async function readInstalledApp(): Promise<InstalledApp | null> {
  try {
    const { App } = await import('@capacitor/app');
    const info = await App.getInfo();
    const versionCode = parseVersionCode(info.build);
    return versionCode === null ? null : { versionCode, versionName: info.version };
  } catch {
    return null;
  }
}

export interface HttpGet {
  (url: string, timeoutMs: number): Promise<{ status: number; data: unknown }>;
}

/**
 * Native HTTP, not `fetch`: the WebView's origin is `https://localhost` and the
 * static site sends no CORS headers (only the API does), so a `fetch` of the
 * site's own file would be blocked. `CapacitorHttp` is part of core and works
 * with `CapacitorHttp.enabled` off.
 */
const nativeGet: HttpGet = async (url, timeoutMs) => {
  const { CapacitorHttp } = await import('@capacitor/core');
  const response = await CapacitorHttp.get({
    url,
    headers: { 'Cache-Control': 'no-cache' },
    connectTimeout: timeoutMs,
    readTimeout: timeoutMs,
  });
  return { status: response.status, data: response.data as unknown };
};

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('failed'));
      },
    );
  });
}

/** `null` for every way the file can be unreachable or malformed: the caller fails silently. */
export async function fetchLatestApk(get: HttpGet = nativeGet): Promise<ApkInfo | null> {
  try {
    const response = await withTimeout(
      get(`${APK_ORIGIN}${VERSION_JSON_PATH}`, CHECK_TIMEOUT_MS),
      CHECK_TIMEOUT_MS,
    );
    if (response.status !== 200) return null;
    const body: unknown = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
    return parseApkInfo(body);
  } catch {
    return null;
  }
}

function readNumber(key: string, storage: Pick<Storage, 'getItem'>): number | null {
  try {
    return parseStoredNumber(storage.getItem(key));
  } catch {
    return null;
  }
}

function writeNumber(key: string, value: number, storage: Pick<Storage, 'setItem'>): void {
  try {
    storage.setItem(key, String(value));
  } catch {
    /* private mode or blocked storage: the check or banner simply returns next launch */
  }
}

function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export interface UpdateStamps {
  readLastChecked(): number | null;
  writeLastChecked(at: number): void;
  readDismissed(): number | null;
  writeDismissed(versionCode: number): void;
}

export function createUpdateStamps(storage: Storage | null = browserStorage()): UpdateStamps {
  return {
    readLastChecked: () => (storage ? readNumber(LAST_CHECKED_KEY, storage) : null),
    writeLastChecked: (at) => storage && writeNumber(LAST_CHECKED_KEY, at, storage),
    readDismissed: () => (storage ? readNumber(DISMISSED_KEY, storage) : null),
    writeDismissed: (code) => storage && writeNumber(DISMISSED_KEY, code, storage),
  };
}
