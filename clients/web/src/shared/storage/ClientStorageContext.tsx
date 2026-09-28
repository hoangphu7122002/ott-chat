import { createContext, useContext } from 'react';
import type { ClientStorage } from './clientStorage';

/**
 * The signed-in user's `ClientStorage` (D-119). Context for the same reason
 * auth is (ADR-007 §5): one storage per session, opened once when a user signs
 * in and closed when they sign out — a lifecycle, which is what a provider is for.
 *
 * `null` means "no user, or not opened yet". Readers treat that as "nothing
 * cached", never as an error: the app must still work, as it did before
 * D-119, with no storage at all.
 *
 * T0 declares it; release #10 T2 provides it (opens IndexedDB per user).
 */
export const ClientStorageContext = createContext<ClientStorage | null>(null);

export function useClientStorage(): ClientStorage | null {
  return useContext(ClientStorageContext);
}
