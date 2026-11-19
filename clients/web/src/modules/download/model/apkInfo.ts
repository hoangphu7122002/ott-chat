/**
 * What `download/version.json` says about the published Android APK, and the
 * pure decisions the download UI makes from it. No I/O, no React.
 *
 * `scripts/mobile/publish-apk.sh` writes the file; this is the only reader. It is
 * parsed defensively on purpose: where a path has no object, CloudFront or the
 * dev server may answer `200` with `index.html`, and "the JSON had the wrong
 * shape" must read as "no app published", never as a broken download button.
 */
export interface ApkInfo {
  readonly version: string;
  readonly versionCode: number;
  /** ISO 8601, UTC. */
  readonly builtAt: string;
  readonly sizeBytes: number;
  /** Lower-case hex SHA-256 of the APK file. */
  readonly sha256: string;
  /** Lower-case hex SHA-256 of the signing certificate. */
  readonly certSha256: string;
  /** File name inside `/download/`, e.g. `ott-chat-1.0.3.apk`. */
  readonly file: string;
}

export const VERSION_JSON_PATH = '/download/version.json';
export const DOWNLOAD_PAGE_PATH = '/download';

const HEX64 = /^[0-9a-f]{64}$/i;
/** The only shape the publisher produces: a link built from anything else is refused. */
const APK_FILE = /^ott-chat-[0-9A-Za-z.-]+\.apk$/;

export function parseApkInfo(raw: unknown): ApkInfo | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { version, versionCode, builtAt, sizeBytes, sha256, certSha256, file } = raw as Record<
    string,
    unknown
  >;
  if (typeof version !== 'string' || version === '') return null;
  if (typeof versionCode !== 'number' || !Number.isInteger(versionCode) || versionCode < 1) return null;
  if (typeof builtAt !== 'string' || Number.isNaN(Date.parse(builtAt))) return null;
  if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes) || sizeBytes <= 0) return null;
  if (typeof sha256 !== 'string' || !HEX64.test(sha256)) return null;
  if (typeof certSha256 !== 'string' || !HEX64.test(certSha256)) return null;
  if (typeof file !== 'string' || !APK_FILE.test(file)) return null;
  return {
    version,
    versionCode,
    builtAt,
    sizeBytes,
    sha256: sha256.toLowerCase(),
    certSha256: certSha256.toLowerCase(),
    file,
  };
}

export function apkPath(info: ApkInfo): string {
  return `/download/${info.file}`;
}

/** `24.3 MB`. Decimal megabytes, as phones and file managers show them. */
export function formatBytes(bytes: number, formatNumber: (n: number) => string): string {
  if (bytes < 1_000_000) return `${formatNumber(Math.max(1, Math.round(bytes / 1000)))} KB`;
  return `${formatNumber(Math.round(bytes / 100_000) / 10)} MB`;
}

export type Platform = 'android' | 'ios' | 'desktop';

export function detectPlatform(userAgent: string, maxTouchPoints = 0): Platform {
  if (/Android/i.test(userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
  // iPadOS 13+ reports itself as a Mac; only a touch screen gives it away.
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'ios';
  return 'desktop';
}

/**
 * Zalo, Facebook, Messenger, Instagram, Line, WeChat: embedded browsers that
 * routinely swallow a file download. The page tells the person to open Chrome.
 */
export function isInAppBrowser(userAgent: string): boolean {
  return /\bZalo\b|Zalo\/|FBAN|FBAV|FB_IAB|FBIOS|Messenger|Instagram|\bLine\/|MicroMessenger/i.test(
    userAgent,
  );
}
