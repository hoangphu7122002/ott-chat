import { connectStoresToStorage } from '@web/stores/persistence';
import { createMemoryClientStorage } from './clientStorage';
import type { ClientStorage } from './clientStorage';

/** Opens one user's storage. The real one is `openClientStorage` (IndexedDB, T1). */
export type OpenClientStorage = (userId: string) => Promise<ClientStorage>;

/**
 * How long the app waits for the cache before rendering without it. Opening
 * IndexedDB and reading one snapshot takes milliseconds; a second means
 * something is stuck (a blocked upgrade, a busy disk), and a white screen is
 * worse than the "Loading…" D-119 set out to remove.
 */
export const OPEN_STORAGE_DEADLINE_MS = 1000;

/**
 * Opens `userId`'s storage and hydrates the stores from it, then calls
 * `onReady(storage)`. The provider renders from `onReady`, so it must always
 * be called, and this is where that is guaranteed:
 *
 * - **Any failure** — the opener rejecting, hydration throwing — still ends in
 *   `onReady`: with a memory storage if nothing opened, or with the storage
 *   that did (writes may still work where the read failed).
 * - **The deadline** passing first calls `onReady(null)`: render now, with
 *   "nothing cached", which every reader (`useSync`, the Query persister)
 *   already handles. When open + hydrate finish later, `onReady(storage)`
 *   follows; a late hydrate is safe because `hydrateStores` never overwrites
 *   what the network already delivered. `null` rather than a stand-in memory
 *   storage, so the storage a reader sees is only ever the real one — one
 *   storage object per user, as the persister needs.
 *
 * After `signal` aborts (the user changed), `onReady` is never called again.
 */
export function openStorageForUser(
  userId: string,
  {
    open,
    onReady,
    signal,
    deadlineMs = OPEN_STORAGE_DEADLINE_MS,
  }: {
    open: OpenClientStorage;
    onReady: (storage: ClientStorage | null) => void;
    signal: AbortSignal;
    deadlineMs?: number;
  },
): void {
  let done = false;
  const deadline = setTimeout(() => {
    if (!done && !signal.aborted) onReady(null);
  }, deadlineMs);
  signal.addEventListener('abort', () => clearTimeout(deadline), { once: true });

  const finish = (storage: ClientStorage) => {
    done = true;
    clearTimeout(deadline);
    if (signal.aborted) {
      // Nobody will ever hold this — close it now (QA-6, D-119 §19), or a
      // connection `onReady` never delivered leaks open until the browser
      // decides to garbage-collect it, which a later `deleteDatabase()` for
      // the same user (sign-out, or the next sign-in's stale-cache sweep)
      // then waits on.
      storage.close();
      return;
    }
    onReady(storage);
  };

  // Through `then`, so an opener that throws synchronously is caught too.
  void Promise.resolve()
    .then(() => open(userId))
    .catch(() => createMemoryClientStorage())
    .then(async (storage) => {
      try {
        await connectStoresToStorage(storage, { signal });
      } catch {
        // Hydration failed; the storage itself is still the right one to write through to.
      }
      finish(storage);
    });
}
