import { useCallback } from 'react';
import type { ReactNode } from 'react';
import { PersistedQueryProvider } from '@web/configs/PersistedQueryProvider';
import { queryClient } from '@web/configs/tanstack-query.config';
import { AuthProvider, SignInPage, useAuthContext, useOnSessionEnd } from '@web/modules/auth';
import { ClientStorageProvider } from '@web/shared/storage';
import { ChatRouterProvider, leaveEndedSessionLocation } from '@web/routes';
import { useClientStorage } from '@web/shared/storage';
import { resetClientState } from '@web/shared/storage/resetClientState';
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
 * Remounts only when the user changes (Q-11): a storage that opens late, the
 * one change for one user, is restored into the running tree instead of
 * remounting it. `PersistedQueryProvider` says how.
 *
 * Also where a session ends (T5): the one place that holds both this user's
 * storage and the query client. The database is also deleted by name, so it
 * goes even when `storage` is still `null` (opening, or past T2's deadline). `useAuth` waits for the reset before it
 * renders the next state, so the next user never sees this one's data.
 */
function QueryProvider({ children }: { children: ReactNode }) {
  const storage = useClientStorage();
  const auth = useAuthContext();
  const userId = auth.status === 'signedIn' ? auth.user.id : null;
  useOnSessionEnd(
    useCallback(
      (previousUserId: string) => resetClientState({ storage, queryClient, previousUserId }),
      [storage],
    ),
  );
  return (
    <PersistedQueryProvider userId={userId} storage={storage} client={queryClient}>
      {children}
    </PersistedQueryProvider>
  );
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
