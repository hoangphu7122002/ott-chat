import { AdminLayout } from '@admin/layouts/AdminLayout';
import { useAuth } from '@admin/modules/auth/AuthProvider';
import { screenFor } from '@admin/modules/auth/model/access';
import { CheckingScreen, GuardErrorScreen, NotAdminScreen } from '@admin/modules/auth/pages/GuardScreens';
import { SignInPage } from '@admin/modules/auth/pages/SignInPage';

/** The guard's decision, drawn: only `admin` reaches the app (`screenFor`). */
export function App() {
  const { state, signOut } = useAuth();

  switch (screenFor(state)) {
    case 'checking':
      return <CheckingScreen />;
    case 'sign-in':
      return <SignInPage reason={state.status === 'signed-out' ? (state.reason ?? null) : null} />;
    case 'not-admin':
      return <NotAdminScreen email={state.status === 'not-admin' ? (state.email ?? null) : null} />;
    case 'error':
      return <GuardErrorScreen />;
    case 'app':
      return state.status === 'admin' ? (
        <AdminLayout
          name={state.me.displayName || state.me.email}
          me={state.me}
          onSignOut={() => void signOut()}
        />
      ) : null;
  }
}
