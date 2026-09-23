import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@web/modules/auth/services/supabaseClient';
import { LocalStorageTokenStorage } from '@web/modules/auth/services/tokenStorage';
import type { TokenStorage } from '@web/modules/auth/services/tokenStorage';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
}

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut'; error: string | null }
  | { status: 'signedIn'; user: AuthUser };

export type UseAuthResult = AuthState & {
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
};

function toAuthUser(session: Session): AuthUser {
  const { user } = session;
  const displayName =
    typeof user.user_metadata.display_name === 'string' && user.user_metadata.display_name.length > 0
      ? (user.user_metadata.display_name as string)
      : (user.email ?? 'Unknown');

  return { id: user.id, email: user.email ?? '', displayName };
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
const defaultTokenStorage = new LocalStorageTokenStorage();

export function useAuth(tokenStorage: TokenStorage = defaultTokenStorage): UseAuthResult {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;

    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (cancelled) return;
      setState(
        session ? { status: 'signedIn', user: toAuthUser(session) } : { status: 'signedOut', error: null },
      );
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        void tokenStorage.set(session.access_token);
        setState({ status: 'signedIn', user: toAuthUser(session) });
      } else {
        void tokenStorage.clear();
        setState((previous) => ({
          status: 'signedOut',
          error: previous.status === 'signedOut' ? previous.error : null,
        }));
      }
    });

    return () => {
      cancelled = true;
      subscription.subscription.unsubscribe();
    };
  }, [tokenStorage]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setState({ status: 'signedOut', error: error.message });
    }
    // On success, onAuthStateChange above drives the transition to signedIn.
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    // onAuthStateChange drives the transition to signedOut.
  }, []);

  return { ...state, signIn, signOut };
}
