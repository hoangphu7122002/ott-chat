import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { chooseService, getConfig, getFeatureFlags, requireSupabase } from '@admin/configs/env.config';
import {
  isOAuthSession,
  readAuthMethods,
  toCodeRequestOutcome,
  toVerifyOutcome,
} from '@admin/modules/auth/model/googleCode';
import type {
  CodeRequestOutcome,
  SessionInspection,
  VerifyOutcome,
} from '@admin/modules/auth/model/googleCode';

const STORAGE_KEY = 'ott.admin.auth';

/**
 * Identity of the signed-in person, and nothing else: supabase-js is used to
 * sign in and hold the session, never to read data (AGENTS.md rule 5). Every
 * business call goes through `/api/v1` with the access token from here.
 */
export interface AuthSession {
  /** `true` on success; `false` for wrong credentials or any sign-in failure. */
  signIn(email: string, password: string): Promise<boolean>;
  /**
   * "Continue with Google" (FR-1.2): leaves the page for Google and comes back to
   * this origin, where supabase-js reads the session out of the URL. `false` only
   * when the redirect could not even start.
   */
  signInWithGoogle(): Promise<boolean>;
  /**
   * Emails a one-time code to an **existing** account. Never creates one
   * (`shouldCreateUser: false`): an admin app must not make accounts. The outcome
   * names a rate limit or a failure to reach the server; any other refusal is
   * `rejected`, which the screen words the same as success, so it cannot be used
   * to find out which addresses have an account.
   */
  requestCode(email: string): Promise<CodeRequestOutcome>;
  /** `ok` when the code was right; otherwise why not (`invalid` is a wrong or an expired code). */
  verifyCode(email: string, code: string): Promise<VerifyOutcome>;
  /**
   * Looks at the stored session without trusting it. `oauth` is the session
   * Google's redirect creates (its `amr` claim says so): the caller must not
   * treat it as signed in (D-155) — it discards it and asks for a code.
   */
  inspectSession(): Promise<SessionInspection>;
  /**
   * Ends the session **on this device only** (`scope: 'local'`: no other device
   * is signed out), and removes the stored copy even when the server could not
   * be told. The caller is mid-flow, not leaving: the `SIGNED_OUT` this causes must not
   * send the app back to the landing screen (`AuthProvider` ignores it then).
   */
  discardSession(): Promise<void>;
  /** The signed-in account's email, for the "not an admin" screen; `null` when signed out. */
  getUserEmail(): Promise<string | null>;
  signOut(): Promise<void>;
  /** The current access token, refreshed by supabase-js when due; `null` when signed out. */
  getAccessToken(): Promise<string | null>;
  /** Calls back when the session ends outside our own `signOut` (token revoked, other tab). */
  onSignedOut(listener: () => void): () => void;
}

function createSupabaseClient(): SupabaseClient {
  const { url, anonKey } = requireSupabase(getConfig());
  return createClient(url, anonKey, {
    // Own storage key: the admin app and the web app run on different
    // origins, but a shared key would make them clobber each other on one.
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // Google returns here with the session in the URL; supabase-js reads it,
      // stores it and removes it from the address bar. `getSession()` waits for that.
      detectSessionInUrl: true,
      storageKey: STORAGE_KEY,
    },
  });
}

/** Built on first use, so a mock-only run needs no Supabase env vars. */
export function createSupabaseSession(make: () => SupabaseClient = createSupabaseClient): AuthSession {
  let client: SupabaseClient | undefined;
  const supabase = (): SupabaseClient => {
    client ??= make();
    return client;
  };

  return {
    async signIn(email, password) {
      const { error } = await supabase().auth.signInWithPassword({ email, password });
      return error === null;
    },
    async signInWithGoogle() {
      const redirectTo = getConfig().authRedirectUrl;
      const { error } = await supabase().auth.signInWithOAuth({
        provider: 'google',
        ...(redirectTo === undefined ? {} : { options: { redirectTo } }),
      });
      return error === null;
    },
    async requestCode(email) {
      try {
        const { error } = await supabase().auth.signInWithOtp({
          email,
          options: { shouldCreateUser: false },
        });
        return toCodeRequestOutcome(error);
      } catch {
        return { ok: false, reason: 'network' };
      }
    },
    async verifyCode(email, code) {
      try {
        const { error } = await supabase().auth.verifyOtp({ email, token: code, type: 'email' });
        return toVerifyOutcome(error);
      } catch {
        return { ok: false, reason: 'network' };
      }
    },
    async inspectSession() {
      const { data } = await supabase().auth.getSession();
      const session = data.session;
      if (session === null) return { status: 'none' };
      if (isOAuthSession(readAuthMethods(session.access_token))) {
        return { status: 'oauth', email: session.user.email ?? null };
      }
      return { status: 'trusted' };
    },
    async discardSession() {
      const failed = await supabase()
        .auth.signOut({ scope: 'local' })
        .then(({ error }) => error !== null)
        .catch(() => true);
      if (failed) {
        // supabase-js can return without removing its session (it could not read it,
        // or the revoke call failed); a session that survives this would be usable.
        try {
          window.localStorage.removeItem(STORAGE_KEY);
        } catch {
          // Nothing more this page can reach.
        }
      }
    },
    async getUserEmail() {
      const { data } = await supabase().auth.getSession();
      return data.session?.user.email ?? null;
    },
    async signOut() {
      await supabase()
        .auth.signOut()
        .catch(() => undefined);
    },
    async getAccessToken() {
      const { data } = await supabase().auth.getSession();
      const token = data.session?.access_token ?? null;
      // Google's own session is never a bearer for the API, even for the instant it exists.
      return token !== null && isOAuthSession(readAuthMethods(token)) ? null : token;
    },
    onSignedOut(listener) {
      const { data } = supabase().auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT') listener();
      });
      return () => data.subscription.unsubscribe();
    },
  };
}

const MOCK_KEY = 'ott.admin.mockEmail';
/** What a Google return leaves in the mock: an OAuth session that is not yet signed in. */
const MOCK_OAUTH_KEY = 'ott.admin.mockOAuthEmail';
/** The mock's one-time code, and the account "Continue with Google" returns as. */
export const MOCK_CODE = '123456';
export const MOCK_GOOGLE_EMAIL = 'google.admin@example.test';
/** An address containing this is answered "rate limited" when a code is requested, to see that screen. */
export const MOCK_RATE_LIMITED = 'ratelimited';

/**
 * No backend, no Supabase: any email and password signs in. The "token" is
 * `mock:<email>`, which `adminService.mock.ts` reads, so an email containing
 * "nonadmin" gets the 403 screen.
 *
 * "Continue with Google" behaves like the real one: it leaves an *unverified*
 * session for `MOCK_GOOGLE_EMAIL` (`inspectSession` says `oauth`), the provider
 * discards it and "emails" a code, and only `verifyCode` with `MOCK_CODE` signs in.
 */
function createMockSession(): AuthSession {
  const read = (key: string): string | null => {
    try {
      return window.sessionStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const listeners = new Set<() => void>();
  const write = (key: string, value: string): void => {
    try {
      window.sessionStorage.setItem(key, value);
    } catch {
      // Not persisted: the session lasts until reload.
    }
  };
  const remove = (key: string): void => {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // Nothing to remove.
    }
  };
  return {
    signIn(email) {
      write(MOCK_KEY, email);
      return Promise.resolve(true);
    },
    signInWithGoogle() {
      write(MOCK_OAUTH_KEY, MOCK_GOOGLE_EMAIL);
      return Promise.resolve(true);
    },
    requestCode(email) {
      return Promise.resolve(
        email.includes(MOCK_RATE_LIMITED)
          ? { ok: false, reason: 'rate-limited', retryAfterSeconds: 45 }
          : { ok: true },
      );
    },
    verifyCode(email, code) {
      if (code !== MOCK_CODE) return Promise.resolve({ ok: false, reason: 'invalid' });
      write(MOCK_KEY, email);
      return Promise.resolve({ ok: true });
    },
    inspectSession() {
      const oauth = read(MOCK_OAUTH_KEY);
      if (oauth !== null) return Promise.resolve({ status: 'oauth', email: oauth });
      return Promise.resolve(read(MOCK_KEY) === null ? { status: 'none' } : { status: 'trusted' });
    },
    discardSession() {
      remove(MOCK_OAUTH_KEY);
      remove(MOCK_KEY);
      return Promise.resolve();
    },
    getUserEmail() {
      return Promise.resolve(read(MOCK_KEY));
    },
    signOut() {
      remove(MOCK_KEY);
      remove(MOCK_OAUTH_KEY);
      listeners.forEach((listener) => listener());
      return Promise.resolve();
    },
    getAccessToken() {
      const email = read(MOCK_KEY);
      return Promise.resolve(email === null ? null : `mock:${email}`);
    },
    onSignedOut(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const authSession: AuthSession = chooseService(getFeatureFlags().USE_MOCK_IDENTITY, {
  mock: createMockSession,
  real: () => createSupabaseSession(),
});
