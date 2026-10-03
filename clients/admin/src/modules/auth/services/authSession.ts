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
          detectSessionInUrl: false,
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
  return {
    signIn(email) {
      try {
        window.sessionStorage.setItem(MOCK_KEY, email);
      } catch {
        // Not persisted: the session lasts until reload.
      }
      return Promise.resolve(true);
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
