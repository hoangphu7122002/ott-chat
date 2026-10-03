import { AdminLayout } from '@admin/layouts/AdminLayout';
import { useAuth } from '@admin/modules/auth/AuthProvider';
import { CheckingScreen, GuardErrorScreen, NotAdminScreen } from '@admin/modules/auth/pages/GuardScreens';
import { SignInPage } from '@admin/modules/auth/pages/SignInPage';

/** The guard's decision, drawn: only `admin` reaches the app. */
export function App() {
  const { state, signOut } = useAuth();

  switch (state.status) {
    case 'restoring':
    case 'checking':
      return <CheckingScreen />;
    case 'signed-out':
      return <SignInPage expired={state.reason === 'expired'} />;
    case 'not-admin':
      return <NotAdminScreen />;
    case 'error':
      return <GuardErrorScreen />;
    case 'admin':
      return <AdminLayout name={state.me.displayName || state.me.email} onSignOut={() => void signOut()} />;
  }
}
