import { useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import {
  createQueryPersistOptions,
  queryClient,
  revalidatePersistedQueries,
} from '@web/configs/tanstack-query.config';
import { AuthProvider, SignInPage, useAuthContext, useOnSessionEnd } from '@web/modules/auth';
import { ClientStorageProvider } from '@web/shared/storage';
import { ChatRouterProvider, leaveEndedSessionLocation } from '@web/routes';
import { useClientStorage } from '@web/shared/storage';
import { resetClientState } from '@web/shared/storage/resetClientState';
import type { ClientStorage } from '@web/shared/storage';
import { I18nProvider } from '@web/shared/i18n';

/**
 * Providers outermost, then the one decision this level makes: signed in or
 * not. Signed in renders the one router (`ChatRouterProvider`) for the whole
 * app — `/`, `/c/:conversationId`, `/profile`, `/contacts` — wired here (T5)
 * because it is the one place that already knows both "signed in" and every
 * screen a Servant wave built. `ShellLayout` itself now lives inside that
 * router's root route (`routes/router.tsx`), not here — its nav needs the
 * router's own `Link`.
 */
function Routes() {
  const auth = useAuthContext();

  if (auth.status === 'loading') return null;

  if (auth.status === 'signedIn') {
    return <ChatRouterProvider />;
  }

  return <SignInPage error={auth.error} onSignIn={auth.signIn} onSignUp={auth.signUp} />;
}

/**
 * TanStack Query, persisted to the signed-in user's storage (D-119, release #10
 * T4). Inside the storage provider, because the persister writes to whatever
 * `useClientStorage()` holds; `null` persists nothing, as before.
 *
 * `PersistQueryClientProvider` restores and subscribes once per mount and
 * ignores a later `persistOptions`, so a different storage (another user) must
 * remount it: the `key` does that, and the old user's subscription ends with it.
 *
 * Also where a session ends (T5): the one place that holds both this user's
 * storage and the query client. The database is also deleted by name, so it
 * goes even when `storage` is still `null` (opening, or past T2's deadline). `useAuth` waits for the reset before it
 * renders the next state, so the next user never sees this one's data.
 */
function QueryProvider({ children }: { children: ReactNode }) {
  const storage = useClientStorage();
  const persistOptions = useMemo(() => createQueryPersistOptions(storage), [storage]);
  useOnSessionEnd(
    useCallback(
      (previousUserId: string) => resetClientState({ storage, queryClient, previousUserId }),
      [storage],
    ),
  );
  return (
    <PersistQueryClientProvider
      key={storageKey(storage)}
      client={queryClient}
      persistOptions={persistOptions}
      // Restored is not fresh (Q-5): revalidate, without holding the first render for it.
      onSuccess={() => {
        void revalidatePersistedQueries(queryClient);
      }}
    >
      {children}
    </PersistQueryClientProvider>
  );
}

const storageKeys = new WeakMap<ClientStorage, number>();
let nextStorageKey = 1;

function storageKey(storage: ClientStorage | null): number {
  if (storage === null) return 0;
  let key = storageKeys.get(storage);
  if (key === undefined) {
    key = nextStorageKey++;
    storageKeys.set(storage, key);
  }
  return key;
}

/**
 * A session that ends in this tab leaves its URL behind (Q-8): registered
 * directly inside auth, outside the storage provider, so it is mounted even
 * while a storage is still opening. Arriving signed out is not a session end,
 * so a followed deep link survives sign-in.
 */
function SessionEndLocation() {
  useOnSessionEnd(leaveEndedSessionLocation);
  return null;
}

export function App() {
  return (
    // `I18nProvider` outermost of everything: the sign-in screen is rendered by
    // the branch below, *before* there is a session, and it has to be in the
    // same language as everything behind it. It owns no data, makes no request
    // and reads no cache, so nothing here depends on auth, on the query client
    // or on this user's storage — which is why it can sit outside all three.
    <I18nProvider>
      <AuthProvider>
        <SessionEndLocation />
        {/* Inside auth: it opens the signed-in user's cache (D-119, T2). */}
        <ClientStorageProvider>
          {/* Inside the storage: it persists to it and wipes it on sign-out (T4, T5). */}
          <QueryProvider>
            <Routes />
          </QueryProvider>
        </ClientStorageProvider>
      </AuthProvider>
    </I18nProvider>
  );
}
