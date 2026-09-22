import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from '@web/modules/auth/hooks/useAuth';
import type { UseAuthResult } from '@web/modules/auth/hooks/useAuth';

/**
 * Auth is module-scoped state that many modules read (ADR-007 §5): the shell
 * shows the display name, every service attaches the token, and a route guard
 * decides whether a screen renders at all.
 *
 * Context rather than a store because there is exactly one session and it has a
 * lifecycle — `useAuth` holds a Supabase subscription that must be set up once
 * and torn down once. A provider makes "once" structural. Without it, two
 * components calling `useAuth` would open two subscriptions and hold two copies
 * of the same truth.
 */
const AuthContext = createContext<UseAuthResult | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}

/** Throws rather than returning null: a component outside the provider is a wiring bug, not a state. */
export function useAuthContext(): UseAuthResult {
  const value = useContext(AuthContext);
  if (value === null) {
    throw new Error('useAuthContext must be used inside <AuthProvider>');
  }
  return value;
}
