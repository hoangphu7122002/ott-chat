import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@web/configs/tanstack-query.config';
import { AuthProvider, SignInPage, useAuthContext } from '@web/modules/auth';
import { ShellLayout } from '@web/shared/layouts/ShellLayout';

/**
 * Providers outermost, then the one decision this level makes: signed in or not.
 *
 * There is no router yet. Adding one before a second signed-in screen exists
 * would be a route table with one route in it — `routes/` is where it goes when
 * the conversation list arrives and a URL has to name which conversation is open.
 */
function Routes() {
  const auth = useAuthContext();

  if (auth.status === 'loading') return null;

  if (auth.status === 'signedIn') {
    return <ShellLayout user={auth.user} onSignOut={() => void auth.signOut()} />;
  }

  return <SignInPage error={auth.error} onSignIn={auth.signIn} />;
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
