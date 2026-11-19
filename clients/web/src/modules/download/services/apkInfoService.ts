import { VERSION_JSON_PATH, parseApkInfo } from '@web/modules/download/model/apkInfo';
import type { ApkInfo } from '@web/modules/download/model/apkInfo';

/**
 * Reads `/download/version.json` from the page's own origin. `null` for every
 * way it can be absent — 404, 403 (a private bucket's "no such key"), network
 * failure, a non-JSON body, a wrong shape — because the callers hide, they do
 * not report. `no-store`: the file is the one thing that must be current.
 */
export async function fetchApkInfo(fetchImpl: typeof fetch = fetch): Promise<ApkInfo | null> {
  try {
    const response = await fetchImpl(VERSION_JSON_PATH, { cache: 'no-store' });
    if (!response.ok) return null;
    return parseApkInfo(await response.json());
  } catch {
    return null;
  }
}
