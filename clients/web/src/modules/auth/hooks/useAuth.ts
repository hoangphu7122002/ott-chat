import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { getConfig } from '@web/configs';
import { runBeforeSignOut } from '@web/modules/auth/services/beforeSignOut';
import { signOutThisDevice } from '@web/modules/auth/services/signOut';
import { authStorage, supabase } from '@web/modules/auth/services/supabaseClient';
import { codeSignInMarker } from '@web/modules/auth/services/codeSignInMarker';
import { requestCodeForExistingAccount } from '@web/modules/auth/services/loginCode';
import { pendingCode } from '@web/modules/auth/services/pendingCode';
import {
  afterCodeRequest,
  codeFailureKey,
  isOAuthSession,
  readAuthMethods,
  sentAtAfter,
} from '@web/modules/auth/model/googleCode';
import { createTokenStorage } from '@web/modules/auth/services/tokenStorage';
import type { TokenStorage } from '@web/modules/auth/services/tokenStorage';
import { createAuthTransitions, createSessionEnd } from '@web/modules/auth/hooks/sessionEnd';
import type { SessionEnd } from '@web/modules/auth/hooks/sessionEnd';
import {
  accountHasPassword,
  HAS_PASSWORD_METADATA_KEY,
  needsDisplayName,
  nextAuthStateAfterPasswordRecovery,
  nextAuthStateAfterProfile,
  nextAuthStateForSession,
  normaliseDisplayName,
  resolveSessionDisplayName,
  sanitisePasswordFlowError,
  sanitiseSignInError,
  sanitiseSignUpError,
} from '@web/modules/auth/model/rules';
import { classifyPasswordResetError, classifySetPasswordError } from '@web/modules/auth/model/passwordFlows';
import type { PasswordResetOutcome, SetPasswordOutcome } from '@web/modules/auth/model/passwordFlows';
import type { FailureText, MessageKey } from '@web/shared/i18n';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  /**
   * FR-1.4: `false` when the account signed in only through an OAuth provider
   * (e.g. Google) and has no `email` identity / password set yet.
   */
  hasPassword?: boolean;
  /** `true` when the session user has no name yet (see `needsDisplayName`). */
  needsDisplayName?: boolean;
}

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut'; error: MessageKey | null }
  | { status: 'passwordRecovery'; user: AuthUser; error: MessageKey | null }
  /**
   * Signed in by email code, and this account has no name yet: the one extra
   * step of the email-first flow. The session exists (and so does the token),
   * but the app is held back until `completeProfile` answers it.
   */
  | { status: 'needsProfile'; user: AuthUser; error: MessageKey | null }
  /**
   * Google returned a session, and it has been discarded (D-155): a 6-digit code
   * was emailed to the address Google vouched for, and **nothing is signed in**
   * until `verifyEmailOtp` succeeds. `sentAt` is when the last code went out
   * (`null`: none known to have, so "send a new code" is available at once);
   * `error` is why the last request or attempt did not simply succeed.
   */
  | { status: 'awaitingCode'; email: string; sentAt: number | null; error: MessageKey | null }
  | { status: 'signedIn'; user: AuthUser };

export type UseAuthResult = AuthState & {
  signIn(email: string, password: string): Promise<void>;
  /**
   * FR-1.1 / UC-02. Resolves to a notice when the account was created but
   * needs confirming before it can sign in (prod has email confirmation on);
   * `null` when sign-up signed the user straight in, or failed — a failure is
   * `error` on the signed-out state, the same as for sign-in.
   *
   * A `FailureText` rather than a sentence (T22): "check your email" is ours
   * and is a key; a Supabase rejection is Supabase's words and is quoted.
   */
  signUp(email: string, password: string, displayName?: string): Promise<FailureText | null>;
  /** FR-1.2: OAuth sign-in (Google) via Supabase Auth. */
  signInWithOAuth(provider?: 'google'): Promise<void>;
  /**
   * FR-1.2: Request a 6-digit one-time login code to `email`. Resolves to the
   * notice to show when the code step should open, or `null` when rate-limited
   * or rejected. Never reveals whether the email exists.
   */
  requestEmailOtp(email: string): Promise<FailureText | null>;
  /** FR-1.2: Verify the 6-digit one-time code sent to `email`. */
  verifyEmailOtp(email: string, code: string): Promise<void>;
  /**
   * New user, after the code: save the chosen name on the session user (the
   * source of the name the app shows) and enter the app. The server-side
   * profile is the caller's to update first (it is another service).
   */
  completeProfile(displayName: string): Promise<void>;
  /**
   * FR-1.7: Request a password-reset link to `email`. Resolves to `sent` for any
   * address unless rate-limited or offline (FR-1.2: never reveals whether the
   * email exists), so the page can show one confirmation and start the resend wait.
   */
  requestPasswordReset(email: string): Promise<PasswordResetOutcome>;
  /**
   * FR-1.7: Complete a password recovery session by setting the new password.
   */
  completePasswordRecovery(newPassword: string): Promise<boolean>;
  /**
   * FR-1.4: Change the signed-in user's password after re-authenticating with
   * `currentPassword` first. Resolves to `null` on success, or a `FailureText`
   * to display on failure.
   */
  changePassword(currentPassword: string, newPassword: string): Promise<FailureText | null>;
  /**
   * FR-1.4: Set a first password on the signed-in account that has none (Google,
   * or an emailed code), without leaving the signed-in state. `needsCode` means
   * Supabase wants the emailed code first (`requestPasswordCode`); retry with it
   * as `code`. On `done` the user's `hasPassword` is already `true`.
   */
  setPassword(newPassword: string, code?: string): Promise<SetPasswordOutcome>;
  /** Emails the signed-in user the code that confirms a password change. `null` when sent, else why not. */
  requestPasswordCode(): Promise<FailureText | null>;
  /**
   * "Send a new code" on the code step after Google, to Google's address and never
   * creating an account. Resolves to the notice to show, or `null` when it was not
   * sent (the reason is `error` on the `awaitingCode` state).
   */
  resendGoogleCode(): Promise<FailureText | null>;
  /** Leaves the code step after Google, back to the landing. Nothing was signed in, so nothing is signed out. */
  cancelGoogleCode(): void;
  signOut(): Promise<void>;
};

function toAuthUser(session: Session): AuthUser {
  const { user } = session;
  const displayName = resolveSessionDisplayName(user.user_metadata, user.email);
  const hasPassword = accountHasPassword(user, readAuthMethods(session.access_token));

  return {
    id: user.id,
    email: user.email ?? '',
    displayName,
    hasPassword,
    needsDisplayName: needsDisplayName(user.user_metadata),
  };
}

/** The state a restored session starts in: a reload on the name step lands on it again. */
function initialStateFor(session: Session): AuthState {
  const user = toAuthUser(session);
  if (codeSignInMarker.isMarked() && user.needsDisplayName === true) {
    return { status: 'needsProfile', user, error: null };
  }
  return { status: 'signedIn', user };
}

/**
 * Tracks the Supabase session (which restores itself from its own persisted
 * storage on load — that's what makes a reload keep the session) and mirrors
 * the access token into `TokenStorage` (D-97) for the future `/api/v1` client.
 */
// A stable singleton default so an unsupplied `tokenStorage` argument does not
// change identity on every render — a fresh instance there would re-trigger the
// effect below (its dependency array includes `tokenStorage`) on every render,
// an infinite subscribe/unsubscribe loop.
const defaultTokenStorage = createTokenStorage();
// Same reason: nothing registers on a default, but its identity must not change.
const defaultSessionEnd = createSessionEnd();

/** One auth transition: whose session it is, and how it changes the state. */
interface Transition {
  readonly userId: string | null;
  update(previous: AuthState): AuthState;
}

export function useAuth(
  tokenStorage: TokenStorage = defaultTokenStorage,
  sessionEnd: SessionEnd = defaultSessionEnd,
): UseAuthResult {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  // What `signOut` calls when Supabase's own `SIGNED_OUT` cannot be trusted
  // to arrive (D-119 §19, QA-6) — set inside the effect below, where
  // `transition` and `tokenStorage` live; `null` before the effect has run,
  // or after it has torn down.
  const endLocalSessionRef = useRef<(() => Promise<void>) | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  // Set while Google's session is being discarded and its code requested. One hand-off at
  // a time: Supabase announces the same session twice (INITIAL_SESSION and a read), and
  // React StrictMode runs the effect twice — a second hand-off would ask for a second
  // code inside Supabase's 60 s window.
  const handOff = useRef<Promise<void> | null>(null);
  // Tokens already handed off. A discarded session's token never legitimately comes back, so an
  // announcement of it that arrives after the hand-off finished (a slow INITIAL_SESSION) is a repeat.
  const handedOff = useRef(new Set<string>());

  useEffect(() => {
    let cancelled = false;

    // D-119, release #10 T5. When the signed-in user changes — sign-out, or
    // someone else signing in in this tab, which Supabase reports as a new
    // session — the previous user's storage, queries and stores are reset
    // *before* the next state renders. `loading` renders none of their screens
    // meanwhile, so the next user can never see a frame of the previous one's data.
    const transition = createAuthTransitions<Transition>({
      sessionEnd,
      userIdOf: (next) => next.userId,
      onEnding: () => {
        if (!cancelled) setState({ status: 'loading' });
      },
      apply: (next) => {
        if (!cancelled) setState(next.update);
      },
    });

    // Shared by the two things that end this device's session: Supabase
    // reporting it (`onAuthStateChange` below) and `signOut` forcing it when
    // Supabase's own report never comes (QA-6). Idempotent either way —
    // `transition` no-ops once `previousUserId` is already `null`.
    const endLocalSession = (): Promise<void> => {
      void tokenStorage.clear();
      return transition({
        userId: null,
        // Not while Google's session is being swapped for a code: discarding it is what raised this.
        update: (previous) =>
          handOff.current !== null || previous.status === 'awaitingCode'
            ? previous
            : { status: 'signedOut', error: previous.status === 'signedOut' ? previous.error : null },
      });
    };
    endLocalSessionRef.current = endLocalSession;

    /**
     * Google's session → its email kept, the session gone from this device, a code on its way
     * (D-155). The token is never mirrored into `TokenStorage` and no state ever says
     * `signedIn` for it. Idempotent while one is running.
     */
    const handOffGoogleSession = (session: Session): Promise<void> => {
      if (handOff.current !== null) return handOff.current;
      if (handedOff.current.has(session.access_token)) return Promise.resolve();
      handedOff.current.add(session.access_token);
      const run = (async () => {
        const email = session.user.email ?? null;
        await signOutThisDevice({
          auth: supabase.auth,
          endLocalSession,
          clearAuthStorage: () => authStorage.clearAll(),
        });
        if (email === null) {
          pendingCode.clear();
          if (!cancelled) setState({ status: 'signedOut', error: 'auth.error.googleFailed' });
          return;
        }
        const startedAt = Date.now();
        // Written before the request: a reload during it lands on the code step (resend available).
        pendingCode.write({ email, startedAt, sentAt: null });
        const outcome = await requestCodeForExistingAccount(supabase.auth, email);
        const awaiting = afterCodeRequest(email, outcome, Date.now());
        pendingCode.write({ email, startedAt, sentAt: awaiting.sentAt });
        setState({
          status: 'awaitingCode',
          email,
          sentAt: awaiting.sentAt,
          error: codeFailureKey(awaiting.notice),
        });
      })().finally(() => {
        handOff.current = null;
      });
      handOff.current = run;
      return run;
    };

    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (cancelled) return;
      if (session && isOAuthSession(readAuthMethods(session.access_token))) {
        void handOffGoogleSession(session);
        return;
      }
      if (session) pendingCode.clear();
      // No session: either nobody, or someone who reloaded on the code step after Google.
      const pending = session ? null : pendingCode.read();
      const next: AuthState = session
        ? initialStateFor(session)
        : pending !== null
          ? { status: 'awaitingCode', email: pending.email, sentAt: pending.sentAt, error: null }
          : { status: 'signedOut', error: null };
      void transition({ userId: session?.user.id ?? null, update: () => next });
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (session && isOAuthSession(readAuthMethods(session.access_token))) {
        // Google's session is not a sign-in. Deferred a tick: supabase-js must not be
        // called from inside its own event callback.
        setTimeout(() => void handOffGoogleSession(session), 0);
        return;
      }
      if (session) {
        pendingCode.clear();
        void tokenStorage.set(session.access_token);
        const user = toAuthUser(session);
        const viaCode = codeSignInMarker.isMarked();
        // A code sign-in that already has a name has nothing left to ask.
        if (viaCode && user.needsDisplayName !== true) codeSignInMarker.clear();
        void transition({
          userId: user.id,
          update: (previous) => nextAuthStateForSession(previous, event, user, viaCode),
        });
      } else {
        void endLocalSession();
      }
    });

    return () => {
      cancelled = true;
      endLocalSessionRef.current = null;
      subscription.subscription.unsubscribe();
    };
  }, [tokenStorage, sessionEnd]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setState({
        status: 'signedOut',
        error: sanitiseSignInError(error.message, 'auth.error.invalidCredentials'),
      });
    }
    // On success, onAuthStateChange above drives the transition to signedIn.
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, displayName?: string): Promise<FailureText | null> => {
      const trimmedName = displayName?.trim();
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            [HAS_PASSWORD_METADATA_KEY]: true,
            ...(trimmedName !== undefined && trimmedName.length > 0 ? { display_name: trimmedName } : {}),
          },
        },
      });
      if (error) {
        setState({ status: 'signedOut', error: sanitiseSignUpError(error.message) });
        return null;
      }
      // With confirmations off (local), a session comes back and
      // onAuthStateChange signs the user in. With them on, it does not.
      return data.session === null ? { key: 'auth.checkYourEmail' } : null;
    },
    [],
  );

  const signInWithOAuth = useCallback(async (provider: 'google' = 'google') => {
    const redirectTo = getConfig().authRedirectUrl;
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      ...(redirectTo !== undefined ? { options: { redirectTo } } : {}),
    });
    if (error) {
      setState({
        status: 'signedOut',
        error: sanitiseSignInError(error.message, 'auth.error.invalidCredentials'),
      });
    }
  }, []);

  const requestEmailOtp = useCallback(async (email: string): Promise<FailureText | null> => {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: true },
    });
    if (error) {
      const sanitised = sanitiseSignInError(error.message, 'auth.error.invalidCredentials');
      // FR-1.2: if the provider error is not a known-safe one (it may leak
      // whether the account exists), advance to the code prompt with the
      // uniform notice rather than exposing it. `Email not confirmed` cannot
      // come from this call, so only rate-limit and network errors are shown.
      if (sanitised === 'auth.error.invalidCredentials' || sanitised === 'auth.error.emailNotConfirmed') {
        setState({ status: 'signedOut', error: null });
        return { key: 'auth.codeSentNotice' };
      }
      setState({ status: 'signedOut', error: sanitised });
      return null;
    }
    setState({ status: 'signedOut', error: null });
    return { key: 'auth.codeSentNotice' };
  }, []);

  const verifyEmailOtp = useCallback(async (email: string, code: string) => {
    // Set before the call: `SIGNED_IN` fires inside it, before it resolves.
    codeSignInMarker.mark();
    const { error } = await supabase.auth.verifyOtp({
      email,
      token: code,
      type: 'email',
    });
    if (error) {
      codeSignInMarker.clear();
      // A wrong or expired code is the usual cause, so say that rather than
      // "email or password is wrong" (BUG-8).
      const failure = sanitiseSignInError(error.message, 'auth.error.invalidOtp');
      // After Google the person stays on the code step: nothing is signed in, and
      // "signed out" would throw the step away on a typo.
      setState((previous) =>
        previous.status === 'awaitingCode'
          ? { ...previous, error: failure }
          : { status: 'signedOut', error: failure },
      );
    }
  }, []);

  const resendGoogleCode = useCallback(async (): Promise<FailureText | null> => {
    const current = stateRef.current;
    if (current.status !== 'awaitingCode') return null;
    const outcome = await requestCodeForExistingAccount(supabase.auth, current.email);
    const sentAt = sentAtAfter(outcome, Date.now(), current.sentAt);
    pendingCode.write({
      email: current.email,
      startedAt: pendingCode.read()?.startedAt ?? Date.now(),
      sentAt,
    });
    setState((previous) =>
      previous.status === 'awaitingCode'
        ? { ...previous, sentAt, error: codeFailureKey(outcome.ok ? null : outcome.reason) }
        : previous,
    );
    return outcome.ok ? { key: 'auth.codeSentNotice' } : null;
  }, []);

  const cancelGoogleCode = useCallback(() => {
    pendingCode.clear();
    setState({ status: 'signedOut', error: null });
  }, []);

  const completeProfile = useCallback(async (displayName: string) => {
    const name = normaliseDisplayName(displayName);
    if (name === null) {
      setState((previous) =>
        nextAuthStateAfterProfile(previous, { ok: false, error: 'auth.error.invalidDisplayName' }),
      );
      return;
    }
    const { data, error } = await supabase.auth.updateUser({ data: { display_name: name } });
    if (error || !data.user) {
      const failure = sanitisePasswordFlowError(error?.message ?? '', 'auth.error.profileSaveFailed');
      setState((previous) => nextAuthStateAfterProfile(previous, { ok: false, error: failure }));
      return;
    }
    codeSignInMarker.clear();
    const updated = data.user;
    setState((previous) =>
      nextAuthStateAfterProfile(previous, {
        ok: true,
        user: {
          id: updated.id,
          email: updated.email ?? '',
          displayName: resolveSessionDisplayName(updated.user_metadata, updated.email),
          // The session's methods are not on this response: keep what the session said.
          hasPassword:
            previous.status === 'needsProfile'
              ? (previous.user.hasPassword ?? accountHasPassword(updated, null))
              : accountHasPassword(updated, null),
          needsDisplayName: false,
        },
      }),
    );
  }, []);

  const requestPasswordReset = useCallback(async (email: string): Promise<PasswordResetOutcome> => {
    const redirectTo = getConfig().authRedirectUrl;
    const { error } = await supabase.auth.resetPasswordForEmail(
      email,
      redirectTo !== undefined ? { redirectTo } : undefined,
    );
    // FR-1.2 & FR-1.7: only a rate limit or a lost connection is told apart; any
    // other answer is `sent`, so account existence is never revealed. The page
    // owns what it shows: nothing here touches the auth state.
    return classifyPasswordResetError(error);
  }, []);

  const completePasswordRecovery = useCallback(async (newPassword: string): Promise<boolean> => {
    const { data, error } = await supabase.auth.updateUser({
      password: newPassword,
      data: { [HAS_PASSWORD_METADATA_KEY]: true },
    });
    if (error) {
      const sanitised = sanitisePasswordFlowError(error.message, 'auth.error.passwordUpdateFailed');
      setState((previous) => nextAuthStateAfterPasswordRecovery(previous, { ok: false, error: sanitised }));
      return false;
    }
    const updatedUser: AuthUser | undefined = data.user
      ? {
          id: data.user.id,
          email: data.user.email ?? '',
          displayName: resolveSessionDisplayName(data.user.user_metadata, data.user.email),
          hasPassword: accountHasPassword(data.user, null),
        }
      : undefined;
    setState((previous) =>
      nextAuthStateAfterPasswordRecovery(previous, {
        ok: true,
        ...(updatedUser !== undefined ? { user: updatedUser } : {}),
      }),
    );
    return true;
  }, []);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<FailureText | null> => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const email = session?.user.email;
      if (!email) {
        return { key: 'profile.error.passwordUpdateFailed' };
      }
      // FR-1.4: Verify the current password by re-authenticating BEFORE updating.
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email,
        password: currentPassword,
      });
      if (verifyError) {
        return { key: 'profile.error.currentPasswordWrong' };
      }
      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
        data: { [HAS_PASSWORD_METADATA_KEY]: true },
      });
      if (updateError) {
        return { key: sanitisePasswordFlowError(updateError.message, 'profile.error.passwordUpdateFailed') };
      }
      return null;
    },
    [],
  );

  const setPassword = useCallback(async (newPassword: string, code?: string): Promise<SetPasswordOutcome> => {
    const { data, error } = await supabase.auth.updateUser({
      password: newPassword,
      data: { [HAS_PASSWORD_METADATA_KEY]: true },
      ...(code !== undefined ? { nonce: code } : {}),
    });
    const outcome = classifySetPasswordError(error, code !== undefined);
    if (outcome.kind === 'done') {
      // Stay signed in: only the flag changes, so the Security section turns into the change form.
      setState((previous) =>
        previous.status === 'signedIn'
          ? {
              status: 'signedIn',
              user: {
                ...previous.user,
                hasPassword: data.user ? accountHasPassword(data.user, null) : true,
              },
            }
          : previous,
      );
    }
    return outcome;
  }, []);

  const requestPasswordCode = useCallback(async (): Promise<FailureText | null> => {
    const { error } = await supabase.auth.reauthenticate();
    if (error === null) return null;
    return { key: sanitisePasswordFlowError(error.message, 'profile.error.codeSendFailed') };
  }, []);

  const signOut = useCallback(async () => {
    // This device only (FR-9.1, Q-3): the user's other devices stay signed in.
    // Normally onAuthStateChange drives the transition to signedOut, and with
    // it the wipe of this device's cache (T5). When Supabase's own signOut()
    // call fails, `signOutThisDevice` ends the local session itself instead
    // of leaving it to an event that may never come (D-119 §19, QA-6).
    codeSignInMarker.clear();
    pendingCode.clear();
    // D-189: retire this phone's push token while the session can still make the call.
    await runBeforeSignOut();
    await signOutThisDevice({
      auth: supabase.auth,
      endLocalSession: () => endLocalSessionRef.current?.() ?? Promise.resolve(),
      clearAuthStorage: () => authStorage.clearAll(),
    });
  }, []);

  return {
    ...state,
    signIn,
    signUp,
    signInWithOAuth,
    requestEmailOtp,
    verifyEmailOtp,
    completeProfile,
    requestPasswordReset,
    completePasswordRecovery,
    changePassword,
    setPassword,
    requestPasswordCode,
    resendGoogleCode,
    cancelGoogleCode,
    signOut,
  };
}
