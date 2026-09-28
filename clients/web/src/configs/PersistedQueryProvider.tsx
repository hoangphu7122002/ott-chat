import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import type { ClientStorage } from '@web/shared/storage';
import {
  createQueryPersistOptions,
  restorePersistedQueries,
  revalidatePersistedQueries,
} from './tanstack-query.config';

export interface PersistedQueryProviderProps {
  /** Who the persisted queries belong to; `null` signed out. A change remounts everything below. */
  readonly userId: string | null;
  /** That user's storage, or `null` while it is not open yet (or never will be). */
  readonly storage: ClientStorage | null;
  readonly client: QueryClient;
  readonly children: ReactNode;
}

/**
 * TanStack Query, persisted to the signed-in user's storage (D-119, release
 * #10 T4), remounted **only on a real user switch** (Q-11).
 *
 * `PersistQueryClientProvider` restores and subscribes once per mount and
 * ignores a later `persistOptions`. It used to be keyed by the storage's
 * identity, so the one legitimate change for one user, a storage that arrives
 * after `OPEN_STORAGE_DEADLINE_MS` (`null` → storage), remounted the whole
 * tree below it and threw away every piece of local state: a half-typed
 * profile field, a composer draft, a scroll position.
 *
 * Now it is keyed by user. Its persister is made once per user and reads the
 * *current* storage through a ref, so writes go to the storage as soon as it
 * exists. The restore the provider ran at mount read whatever storage there
 * was then; when a later one arrives, it is restored once here and then
 * revalidated, the same "restored is not fresh" rule as Q-5. Restoring over
 * queries fetched meanwhile is safe: `hydrate` never replaces data newer than
 * what it brings.
 */
export function PersistedQueryProvider({ userId, storage, client, children }: PersistedQueryProviderProps) {
  return (
    <UserQueryProvider key={userId ?? ''} storage={storage} client={client}>
      {children}
    </UserQueryProvider>
  );
}

function UserQueryProvider({ storage, client, children }: Omit<PersistedQueryProviderProps, 'userId'>) {
  const current = useRef(storage);
  // Before any passive effect, the provider's mount restore included: that
  // restore, and every write after it, reads `current`.
  useLayoutEffect(() => {
    current.current = storage;
  }, [storage]);

  const [persistOptions] = useState(() => createQueryPersistOptions(() => current.current));

  // The storage the provider's own mount restore read. Its effect runs in the
  // same commit as this component's first render, with `current` as rendered.
  const restoredFrom = useRef(storage);
  useEffect(() => {
    if (storage === null || storage === restoredFrom.current) return;
    restoredFrom.current = storage;
    void restorePersistedQueries(client, persistOptions)
      .then(() => revalidatePersistedQueries(client))
      .catch(() => {
        // The restore already discarded an unreadable copy; the network answers.
      });
  }, [client, persistOptions, storage]);

  return (
    <PersistQueryClientProvider
      client={client}
      persistOptions={persistOptions}
      // Restored is not fresh (Q-5): revalidate, without holding the first render for it.
      onSuccess={() => {
        void revalidatePersistedQueries(client);
      }}
    >
      {children}
    </PersistQueryClientProvider>
  );
}
