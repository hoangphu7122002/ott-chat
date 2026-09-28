import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuthContext } from '@web/modules/auth';
import type { ClientStorage } from './clientStorage';
import { ClientStorageContext } from './ClientStorageContext';
import { openStorageForUser } from './openStorageForUser';
import type { OpenClientStorage } from './openStorageForUser';
import { openOwnClientStorage } from './staleCaches';

interface Opened {
  readonly userId: string;
  /** `null` once the deadline passed before open + hydrate finished. */
  readonly storage: ClientStorage | null;
}

/**
 * Opens the signed-in user's `ClientStorage`, hydrates the stores from it,
 * and only then provides it (D-119, release #10 T2). So a non-null
 * `useClientStorage()` always means "the stores already hold the cache" —
 * `useSync` (T3) can start on it without racing hydration.
 *
 * While a signed-in user's storage is opening, **nothing below renders**, for
 * at most `OPEN_STORAGE_DEADLINE_MS`. That usually costs one IndexedDB open
 * (milliseconds) and buys the point of the release: the first frame is the
 * cached list, not "Loading conversations…" replaced a moment later. Past the
 * deadline, children render with `null` ("nothing cached") and the storage
 * follows when it is ready; any failure ends in a memory storage. Both rules
 * live in `openStorageForUser`. Signed out, or while auth itself is loading,
 * children render at once with `null` — there is nobody to cache for.
 *
 * One storage object per user, never flipped back to `null` for the same
 * user. The only change for one user is the late case, `null` → storage,
 * once, and the Query provider restores it without remounting (Q-11).
 *
 * A different user, or sign-out, stops the write-through into the old storage
 * and opens the new one. Deleting the old one is sign-out's job (T5), not
 * this provider's — it never calls `wipe()`.
 */
export function ClientStorageProvider({
  children,
  // Module level, so an unsupplied `open` keeps one identity across renders —
  // a fresh function would re-run the effect below on every render. It first
  // deletes any other user's cache left from a session that ended unseen (Q-2).
  open = openOwnClientStorage,
}: {
  children: ReactNode;
  open?: OpenClientStorage;
}) {
  const auth = useAuthContext();
  const userId = auth.status === 'signedIn' ? auth.user.id : null;
  const [opened, setOpened] = useState<Opened | null>(null);
  // The storage this effect run delivered, so its cleanup can release the
  // connection even when `opened` context never held it (QA-6): `setOpened`
  // is what other code reads, but this ref is what guarantees a close.
  const deliveredRef = useRef<ClientStorage | null>(null);

  useEffect(() => {
    if (userId === null) return;
    const controller = new AbortController();
    deliveredRef.current = null;

    openStorageForUser(userId, {
      open,
      signal: controller.signal,
      onReady: (storage) => {
        deliveredRef.current = storage;
        setOpened({ userId, storage });
      },
    });

    // Aborting also stops this storage's write-through (`connectStoresToStorage`).
    // Forgetting `opened` matters for the same user signing back in: the
    // storage they had before may have been wiped by sign-out (T5).
    //
    // Closing here (QA-6, D-119 §19) is a safety net, not this provider's
    // primary job — deleting is still sign-out's (T5) — but it guarantees the
    // connection this effect opened is released the moment nothing here
    // needs it any more, whether or not sign-out's own wipe got to the same
    // object first (closing twice is a no-op).
    return () => {
      controller.abort();
      deliveredRef.current?.close();
      deliveredRef.current = null;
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
