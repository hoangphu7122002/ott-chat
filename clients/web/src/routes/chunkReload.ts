/**
 * Route pages are separate chunks with content-hashed names. After a deploy the
 * old names are deleted from the bucket, so a tab opened before it asks for a
 * chunk that no longer exists and the dynamic `import()` rejects. The fix is the
 * new `index.html`, which names the new chunks: one full reload.
 *
 * Exactly one, guarded by `sessionStorage`: a chunk that is missing for another
 * reason (offline, a blocked CDN) must show the router's error screen, not
 * reload forever.
 */

/** Chrome/Firefox, Safari, webpack-style, and Vite's own CSS preload failure. */
const CHUNK_ERROR_PATTERN =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed|Loading CSS chunk|Unable to preload CSS/i;

export const CHUNK_RELOAD_KEY = 'ott.chunkReloadAt';

/** One reload per this window; a later deploy in a long-lived tab may reload again. */
export const CHUNK_RELOAD_WINDOW_MS = 10 * 60 * 1000;

export function isChunkLoadError(cause: unknown): boolean {
  if (cause instanceof Error) {
    return cause.name === 'ChunkLoadError' || CHUNK_ERROR_PATTERN.test(cause.message);
  }
  return typeof cause === 'string' && CHUNK_ERROR_PATTERN.test(cause);
}

/** The slice of `Storage` this needs, so a test can pass a fake. */
export interface ReloadGuardStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Records the reload and says whether to perform it. `false` when this tab
 * already reloaded within the window, and when storage is unusable (private
 * mode, blocked): without a record a loop cannot be ruled out, so it does not
 * reload at all.
 */
export function claimChunkReload(storage: ReloadGuardStorage | null, now: number): boolean {
  if (storage === null) return false;
  try {
    const previous = Number(storage.getItem(CHUNK_RELOAD_KEY));
    // `previous > now` is a clock that went backwards: treat the record as stale
    // rather than blocking forever.
    const recent =
      Number.isFinite(previous) && previous > 0 && previous <= now && now - previous < CHUNK_RELOAD_WINDOW_MS;
    if (recent) return false;
    storage.setItem(CHUNK_RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

function sessionStorageOrNull(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Reloads the page once if the guard allows it. Returns whether it did. */
export function reloadOnceForNewDeploy(): boolean {
  if (!claimChunkReload(sessionStorageOrNull(), Date.now())) return false;
  window.location.reload();
  return true;
}

/**
 * Wraps a dynamic import. On a chunk-load failure it reloads (once) and returns
 * a promise that never settles — the page is going away, so no error screen
 * flashes first. When the guard refuses, the error propagates to the router's
 * error component.
 */
export function guardedImport<T>(
  importer: () => Promise<T>,
  reload: () => boolean = reloadOnceForNewDeploy,
): () => Promise<T> {
  return async () => {
    try {
      return await importer();
    } catch (cause) {
      if (isChunkLoadError(cause) && reload()) return new Promise<T>(() => undefined);
      throw cause;
    }
  };
}

/**
 * Vite dispatches `vite:preloadError` when a chunk's own preload (its CSS, its
 * `modulepreload` imports) fails, which covers failures `guardedImport` never
 * sees. `preventDefault` keeps the doomed import from throwing before the reload.
 */
export function installChunkReload(): void {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadOnceForNewDeploy()) event.preventDefault();
  });
}
