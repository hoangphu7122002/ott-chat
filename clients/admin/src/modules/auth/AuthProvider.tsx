import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { checkAccess } from './model/access';
import type { AuthState } from './model/access';
import { readOAuthReturnError, stripOAuthReturn } from './model/oauthReturn';
import { getFeatureFlags } from '@admin/configs/env.config';
import { adminService } from './services/adminService';
import { authSession } from './services/authSession';

interface Auth {
  readonly state: AuthState;
  /** Resolves `false` when the credentials were refused. On success the guard check runs. */
  readonly signIn: (email: string, password: string) => Promise<boolean>;
  /** Leaves for Google; the guard runs when the browser comes back. `false` if it could not start. */
  readonly signInWithGoogle: () => Promise<boolean>;
  /** Emails a code to an existing account. Never says whether the address has one. */
  readonly requestCode: (email: string) => Promise<void>;
  /** Resolves `false` for a wrong or expired code. On success the guard check runs. */
  readonly verifyCode: (email: string, code: string) => Promise<boolean>;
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
    const verdict = await checkAccess(
      () => adminService.getMe(),
      () => authSession.signOut(),
    );
    if (verdict.status !== 'not-admin') {
      setState(verdict);
      return;
    }
    // Say which account was refused, so the person can ask an admin to grant exactly that one.
    const email = await authSession.getUserEmail().catch(() => null);
    setState(email === null ? verdict : { status: 'not-admin', email });
  }, []);

  const signOut = useCallback(async () => {
    await authSession.signOut();
    queryClient.clear();
    setState({ status: 'signed-out' });
  }, [queryClient]);

  // Restore a session from a previous visit, or from Google's redirect back to
  // this page (supabase-js reads it out of the URL; `getAccessToken` waits for that).
  useEffect(() => {
    let cancelled = false;
    const oauthFailure = readOAuthReturnError(window.location.search, window.location.hash);
    if (oauthFailure !== null) {
      console.warn('Google sign-in failed:', oauthFailure);
      window.history.replaceState(null, '', stripOAuthReturn(window.location.href));
    }
    void authSession.getAccessToken().then((token) => {
      if (cancelled) return;
      if (token !== null) void check();
      else
        setState(
          oauthFailure === null ? { status: 'signed-out' } : { status: 'signed-out', reason: 'oauth-failed' },
        );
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

  const signInWithGoogle = useCallback(async () => {
    const started = await authSession.signInWithGoogle();
    // The mock signs in on the spot; the real one navigates away and never gets here.
    if (started && getFeatureFlags().USE_MOCK_IDENTITY) await check();
    return started;
  }, [check]);

  const requestCode = useCallback((email: string) => authSession.requestCode(email), []);

  const verifyCode = useCallback(
    async (email: string, code: string) => {
      if (!(await authSession.verifyCode(email, code))) return false;
      await check();
      return true;
    },
    [check],
  );

  const value = useMemo<Auth>(
    () => ({ state, signIn, signInWithGoogle, requestCode, verifyCode, signOut, recheck: check }),
    [state, signIn, signInWithGoogle, requestCode, verifyCode, signOut, check],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const value = useContext(AuthContext);
  if (value === null) throw new Error('useAuth() outside <AuthProvider>');
  return value;
}
