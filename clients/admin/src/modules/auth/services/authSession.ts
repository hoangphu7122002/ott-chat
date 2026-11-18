import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { chooseService, getConfig, getFeatureFlags, requireSupabase } from '@admin/configs/env.config';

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
   * (`shouldCreateUser: false`): an admin app must not make accounts. Resolves
   * the same whether or not the address has an account, so it cannot be used to
   * find out which do.
   */
  requestCode(email: string): Promise<void>;
  /** `true` when the code was right; `false` for a wrong or expired one. */
  verifyCode(email: string, code: string): Promise<boolean>;
  /** The signed-in account's email, for the "not an admin" screen; `null` when signed out. */
  getUserEmail(): Promise<string | null>;
  signOut(): Promise<void>;
  /** The current access token, refreshed by supabase-js when due; `null` when signed out. */
  getAccessToken(): Promise<string | null>;
  /** Calls back when the session ends outside our own `signOut` (token revoked, other tab). */
  onSignedOut(listener: () => void): () => void;
}

/** Built on first use, so a mock-only run needs no Supabase env vars. */
function createSupabaseSession(): AuthSession {
  let client: SupabaseClient | undefined;
  const supabase = (): SupabaseClient => {
    if (client === undefined) {
      const { url, anonKey } = requireSupabase(getConfig());
      client = createClient(url, anonKey, {
        // Own storage key: the admin app and the web app run on different
        // origins, but a shared key would make them clobber each other on one.
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          // Google returns here with the session in the URL; supabase-js reads it,
          // stores it and removes it from the address bar. `getSession()` waits for that.
          detectSessionInUrl: true,
          storageKey: 'ott.admin.auth',
        },
      });
    }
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
      // Every outcome looks the same to the caller: an unknown address, a rate
      // limit and a sent mail all end on "a code is on its way, if it can be".
      await supabase()
        .auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
        .catch(() => undefined);
    },
    async verifyCode(email, code) {
      const { error } = await supabase().auth.verifyOtp({ email, token: code, type: 'email' });
      return error === null;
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
      return data.session?.access_token ?? null;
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
/** The mock's one-time code, and the account "Continue with Google" signs in as. */
export const MOCK_CODE = '123456';
export const MOCK_GOOGLE_EMAIL = 'google.admin@example.test';

/**
 * No backend, no Supabase: any email and password signs in. The "token" is
 * `mock:<email>`, which `adminService.mock.ts` reads, so an email containing
 * "nonadmin" gets the 403 screen.
 */
function createMockSession(): AuthSession {
  const read = (): string | null => {
    try {
      return window.sessionStorage.getItem(MOCK_KEY);
    } catch {
      return null;
    }
  };
  const listeners = new Set<() => void>();
  const remember = (email: string): void => {
    try {
      window.sessionStorage.setItem(MOCK_KEY, email);
    } catch {
      // Not persisted: the session lasts until reload.
    }
  };
  return {
    signIn(email) {
      remember(email);
      return Promise.resolve(true);
    },
    signInWithGoogle() {
      remember(MOCK_GOOGLE_EMAIL);
      return Promise.resolve(true);
    },
    requestCode() {
      return Promise.resolve();
    },
    verifyCode(email, code) {
      if (code !== MOCK_CODE) return Promise.resolve(false);
      remember(email);
      return Promise.resolve(true);
    },
    getUserEmail() {
      return Promise.resolve(read());
    },
    signOut() {
      try {
        window.sessionStorage.removeItem(MOCK_KEY);
      } catch {
        // Nothing to remove.
      }
      listeners.forEach((listener) => listener());
      return Promise.resolve();
    },
    getAccessToken() {
      const email = read();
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
  real: createSupabaseSession,
});
