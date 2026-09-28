import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { createSessionEnd } from '@web/modules/auth/hooks/sessionEnd';
import type { SessionEnd, SessionEndHandler } from '@web/modules/auth/hooks/sessionEnd';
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
const SessionEndContext = createContext<SessionEnd | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [sessionEnd] = useState(createSessionEnd);
  const auth = useAuth(undefined, sessionEnd);
  return (
    <SessionEndContext.Provider value={sessionEnd}>
      <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>
    </SessionEndContext.Provider>
  );
}

/**
 * Runs `handler` when the signed-in user's session ends — sign-out, or another
 * user signing in in this tab — and holds the next auth state back until it
 * resolves (D-119, release #10 T5). For whoever holds that user's data on
 * this device; `handler` should be stable (`useCallback`).
 */
export function useOnSessionEnd(handler: SessionEndHandler): void {
  const sessionEnd = useContext(SessionEndContext);
  if (sessionEnd === null) {
    throw new Error('useOnSessionEnd must be used inside <AuthProvider>');
  }
  useEffect(() => sessionEnd.register(handler), [sessionEnd, handler]);
}

/** Throws rather than returning null: a component outside the provider is a wiring bug, not a state. */
export function useAuthContext(): UseAuthResult {
  const value = useContext(AuthContext);
  if (value === null) {
    throw new Error('useAuthContext must be used inside <AuthProvider>');
  }
  return value;
}
