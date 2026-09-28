import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@web/configs/tanstack-query.config';
import { AuthProvider, SignInPage, useAuthContext } from '@web/modules/auth';
import { ChatRouterProvider } from '@web/routes';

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
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Routes />
      </AuthProvider>
    </QueryClientProvider>
  );
}
