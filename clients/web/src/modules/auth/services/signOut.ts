import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Signs out of **this device only** (FR-1.2, Q-3).
 *
 * Supabase's default is `scope: 'global'`, which revokes the refresh token of
 * every session the user has: signing out on the laptop would log the phone
 * out too. FR-9.1 says a user is signed in on several devices at once, so
 * `'local'` — this session ends, the others keep theirs. This device's cache is
 * still deleted: that is the session end in `useAuth` (D-119, T5), which the
 * resulting `SIGNED_OUT` event triggers.
 */
export async function signOutThisDevice(auth: Pick<SupabaseClient['auth'], 'signOut'>): Promise<void> {
  await auth.signOut({ scope: 'local' });
}
