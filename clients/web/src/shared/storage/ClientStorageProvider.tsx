import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { connectStoresToStorage } from '@web/stores/persistence';
import { createMemoryClientStorage } from './clientStorage';
import type { ClientStorage } from './clientStorage';
import { ClientStorageContext } from './ClientStorageContext';
import { openClientStorage } from './indexedDbStorage';

/**
 * Opens one user's storage. The default is `openClientStorage` (IndexedDB,
 * T1), which never rejects: it falls back to memory itself. A module-level
 * function either way, so `open` keeps one identity across renders — a fresh
 * one would re-run the effect below on every render.
 */
export type OpenClientStorage = (userId: string) => Promise<ClientStorage>;

interface Opened {
  readonly userId: string;
  readonly storage: ClientStorage;
}

/**
 * Opens the signed-in user's `ClientStorage`, hydrates the stores from it,
 * and only then provides it (D-119, release #10 T2). So a non-null
 * `useClientStorage()` always means "the stores already hold the cache" —
 * `useSync` (T3) can start on it without racing hydration.
 *
 * While a signed-in user's storage is opening, **nothing below renders**. That
 * costs one IndexedDB open (milliseconds) and buys the point of the release:
 * the first frame is the cached list, not "Loading conversations…" replaced a
 * moment later. Signed out, or while auth itself is loading, children render
 * at once with `null` — there is nobody to cache for.
 *
 * One storage object per user, never flipped back to `null` for the same
 * user: the Query persister (T4) mounts once per storage identity.
 *
 * A different user, or sign-out, stops the write-through into the old storage
 * and opens the new one. Deleting the old one is sign-out's job (T5), not
 * this provider's — it never calls `wipe()`.
 */
export function ClientStorageProvider({
  children,
  open = openClientStorage,
}: {
  children: ReactNode;
  open?: OpenClientStorage;
}) {
  const auth = useAuthContext();
  const userId = auth.status === 'signedIn' ? auth.user.id : null;
  const [opened, setOpened] = useState<Opened | null>(null);

  useEffect(() => {
    if (userId === null) return;
    const controller = new AbortController();

    void open(userId)
      // An opener that fails anyway still leaves a working app: memory is the
      // behaviour before D-119.
      .catch(() => createMemoryClientStorage())
      .then(async (storage) => {
        await connectStoresToStorage(storage, { signal: controller.signal });
        if (!controller.signal.aborted) setOpened({ userId, storage });
      });

    // Aborting also stops this storage's write-through (`connectStoresToStorage`).
    // Forgetting `opened` matters for the same user signing back in: the
    // storage they had before may have been wiped by sign-out (T5).
    return () => {
      controller.abort();
      setOpened(null);
    };
  }, [open, userId]);

  if (userId === null) {
    return <ClientStorageContext.Provider value={null}>{children}</ClientStorageContext.Provider>;
  }

  // Checked here as well as reset in the cleanup: an `opened` for someone
  // else is stale the moment the user changes, not one render later.
  if (opened?.userId !== userId) return null;

  return <ClientStorageContext.Provider value={opened.storage}>{children}</ClientStorageContext.Provider>;
}
