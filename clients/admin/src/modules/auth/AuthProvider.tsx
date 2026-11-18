import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { checkAccess } from './model/access';
import type { AuthState } from './model/access';
import { afterCodeRequest, resumeAwaiting, sentAtAfter } from './model/googleCode';
import type { CodeRequestOutcome, VerifyOutcome } from './model/googleCode';
import { readOAuthReturnError, stripOAuthReturn } from './model/oauthReturn';
import { getFeatureFlags } from '@admin/configs/env.config';
import { adminService } from './services/adminService';
import { authSession } from './services/authSession';
import { pendingCode } from './services/pendingCode';

interface Auth {
  readonly state: AuthState;
  /** Resolves `false` when the credentials were refused. On success the guard check runs. */
  readonly signIn: (email: string, password: string) => Promise<boolean>;
  /**
   * Leaves for Google. When the browser comes back the provider discards Google's
   * session and moves to `awaiting-code` (D-155); nothing is signed in until a
   * code is verified. `false` if the redirect could not start.
   */
  readonly signInWithGoogle: () => Promise<boolean>;
  /**
   * Emails a code to an existing account. While waiting for the code after
   * Google this is also "send a new code": the countdown and the stored marker follow it.
   */
  readonly requestCode: (email: string) => Promise<CodeRequestOutcome>;
  /** On success the guard check runs. Otherwise says why not; the state does not change. */
  readonly verifyCode: (email: string, code: string) => Promise<VerifyOutcome>;
  /** Leaves the code step after Google, back to the landing. Nothing was signed in, so nothing is signed out. */
  readonly cancelGoogleCode: () => void;
  readonly signOut: () => Promise<void>;
  /** Re-runs the `/admin/me` check (the error screen's Try again). */
  readonly recheck: () => Promise<void>;
}

const AuthContext = createContext<Auth | null>(null);

/**
 * Owns the guard. Nothing but a 200 from `/admin/me` renders the app; the
 * screens read `state` and nothing else. Sign-out clears every cached query, so
 * the next person never sees the last one's figures.
 *
 * **Google never signs anyone in by itself** (D-155). The session its redirect
 * creates is found on load (`inspectSession` → `oauth`), its email is taken, the
 * session is discarded on this device, a code is emailed, and the person is
 * `awaiting-code` until `verifyCode` succeeds — only that session reaches the guard.
 */
export function AuthProvider({ children }: { readonly children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: 'restoring' });
  const stateRef = useRef(state);
  stateRef.current = state;
  const restoringOnce = useRef<Promise<void> | null>(null);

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

  /** Google's session → its email kept, the session gone from this device, a code on its way. */
  const handOffGoogleSession = useCallback(async (email: string | null) => {
    setState({ status: 'restoring' });
    await authSession.discardSession();
    if (email === null) {
      pendingCode.clear();
      setState({ status: 'signed-out', reason: 'oauth-failed' });
      return;
    }
    const startedAt = Date.now();
    // Written before the request: a reload during it lands on the code step (resend available).
    pendingCode.write({ email, startedAt, sentAt: null });
    const outcome = await authSession.requestCode(email);
    const awaiting = afterCodeRequest(email, outcome, Date.now());
    pendingCode.write({ email, startedAt, sentAt: awaiting.sentAt });
    setState({ status: 'awaiting-code', ...awaiting });
  }, []);

  /** Decides what the stored session, or the marker of an interrupted code step, means. */
  const restore = useCallback(
    async (oauthFailed: boolean) => {
      const seen = await authSession.inspectSession();
      if (seen.status === 'oauth') return handOffGoogleSession(seen.email);
      if (seen.status === 'trusted') {
        pendingCode.clear();
        return check();
      }
      const pending = pendingCode.read();
      if (pending !== null && !oauthFailed) {
        setState({ status: 'awaiting-code', ...resumeAwaiting(pending) });
        return;
      }
      pendingCode.clear();
      setState(oauthFailed ? { status: 'signed-out', reason: 'oauth-failed' } : { status: 'signed-out' });
    },
    [check, handOffGoogleSession],
  );

  const signOut = useCallback(async () => {
    pendingCode.clear();
    await authSession.signOut();
    queryClient.clear();
    setState({ status: 'signed-out' });
  }, [queryClient]);

  // Restore a session from a previous visit, or from Google's redirect back to
  // this page (supabase-js reads it out of the URL; `inspectSession` waits for that).
  // Once only: React StrictMode runs effects twice in development, and a second
  // hand-off would ask for a second code inside Supabase's 60 s window.
  useEffect(() => {
    restoringOnce.current ??= (() => {
      const oauthFailure = readOAuthReturnError(window.location.search, window.location.hash);
      if (oauthFailure !== null) {
        console.warn('Google sign-in failed:', oauthFailure);
        window.history.replaceState(null, '', stripOAuthReturn(window.location.href));
      }
      return restore(oauthFailure !== null);
    })();
  }, [restore]);

  useEffect(
    () =>
      authSession.onSignedOut(() => {
        queryClient.clear();
        // Not while mid sign-in: discarding Google's session is what raised this.
        setState((current) =>
          current.status === 'signed-out' ||
          current.status === 'awaiting-code' ||
          current.status === 'restoring'
            ? current
            : { status: 'signed-out' },
        );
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
    // The mock "returns" on the spot; the real one navigates away and never gets here.
    if (started && getFeatureFlags().USE_MOCK_IDENTITY) await restore(false);
    return started;
  }, [restore]);

  const requestCode = useCallback(async (email: string) => {
    const outcome = await authSession.requestCode(email);
    const current = stateRef.current;
    if (current.status === 'awaiting-code' && current.email === email) {
      const sentAt = sentAtAfter(outcome, Date.now(), current.sentAt);
      pendingCode.write({ email, startedAt: pendingCode.read()?.startedAt ?? Date.now(), sentAt });
      setState({ ...current, sentAt, notice: outcome.ok ? null : outcome.reason });
    }
    return outcome;
  }, []);

  const verifyCode = useCallback(
    async (email: string, code: string) => {
      const outcome = await authSession.verifyCode(email, code);
      if (!outcome.ok) return outcome;
      pendingCode.clear();
      await check();
      return outcome;
    },
    [check],
  );

  const cancelGoogleCode = useCallback(() => {
    pendingCode.clear();
    setState({ status: 'signed-out' });
  }, []);

  const value = useMemo<Auth>(
    () => ({
      state,
      signIn,
      signInWithGoogle,
      requestCode,
      verifyCode,
      cancelGoogleCode,
      signOut,
      recheck: check,
    }),
    [state, signIn, signInWithGoogle, requestCode, verifyCode, cancelGoogleCode, signOut, check],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const value = useContext(AuthContext);
  if (value === null) throw new Error('useAuth() outside <AuthProvider>');
  return value;
}
