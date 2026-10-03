import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { checkAccess } from './model/access';
import type { AuthState } from './model/access';
import { adminService } from './services/adminService';
import { authSession } from './services/authSession';

interface Auth {
  readonly state: AuthState;
  /** Resolves `false` when the credentials were refused. On success the guard check runs. */
  readonly signIn: (email: string, password: string) => Promise<boolean>;
  readonly signOut: () => Promise<void>;
  /** Re-runs the `/admin/me` check (the error screen's Try again). */
  readonly recheck: () => Promise<void>;
}

const AuthContext = createContext<Auth | null>(null);

/**
 * Owns the guard. Nothing but a 200 from `/admin/me` renders the app; the
 * screens read `state` and nothing else. Sign-out clears every cached query, so
 * the next person never sees the last one's figures.
 */
export function AuthProvider({ children }: { readonly children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: 'restoring' });

  const check = useCallback(async () => {
    setState({ status: 'checking' });
    setState(
      await checkAccess(
        () => adminService.getMe(),
        () => authSession.signOut(),
      ),
    );
  }, []);

  const signOut = useCallback(async () => {
    await authSession.signOut();
    queryClient.clear();
    setState({ status: 'signed-out' });
  }, [queryClient]);

  // Restore a session from a previous visit, if there is one.
  useEffect(() => {
    let cancelled = false;
    void authSession.getAccessToken().then((token) => {
      if (cancelled) return;
      if (token === null) setState({ status: 'signed-out' });
      else void check();
    });
    return () => {
      cancelled = true;
    };
  }, [check]);

  useEffect(
    () =>
      authSession.onSignedOut(() => {
        queryClient.clear();
        setState((current) => (current.status === 'signed-out' ? current : { status: 'signed-out' }));
      }),
    [queryClient],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (!(await authSession.signIn(email, password))) return false;
      await check();
      return true;
    },
    [check],
  );

  const value = useMemo<Auth>(
    () => ({ state, signIn, signOut, recheck: check }),
    [state, signIn, signOut, check],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const value = useContext(AuthContext);
  if (value === null) throw new Error('useAuth() outside <AuthProvider>');
  return value;
}
