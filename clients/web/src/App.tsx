import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@web/configs/tanstack-query.config';
import { AuthProvider, SignInPage, useAuthContext } from '@web/modules/auth';
import { ChatRouterProvider } from '@web/routes';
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

export function App() {
  return (
    // `I18nProvider` outermost of the three: the sign-in screen is rendered by
    // the branch below, *before* there is a session, and it has to be in the
    // same language as everything behind it. It owns no data and makes no
    // request, so nothing here depends on the query client or on auth.
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Routes />
        </AuthProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
}
