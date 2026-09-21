import { useAuth } from './auth/useAuth';
import { SignInPage } from './pages/SignInPage';
import { ShellPage } from './pages/ShellPage';

/** Two routes only (T3): sign-in, or the signed-in shell. No router — auth state decides. */
export function App() {
  const auth = useAuth();

  if (auth.status === 'loading') {
    return null;
  }

  if (auth.status === 'signedIn') {
    return <ShellPage user={auth.user} onSignOut={() => void auth.signOut()} />;
  }

  return <SignInPage error={auth.error} onSignIn={auth.signIn} />;
}
