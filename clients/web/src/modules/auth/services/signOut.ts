import type { SupabaseClient } from '@supabase/supabase-js';

export interface SignOutDeps {
  readonly auth: Pick<SupabaseClient['auth'], 'signOut'>;
  /** Ends this device's session in the app: the token, the cache, the history tags. */
  readonly endLocalSession: () => Promise<void>;
  /** Removes Supabase's own session record, whatever its `signOut()` call did or did not do. */
  readonly clearAuthStorage: () => void | Promise<void>;
}

/**
 * Signs out of **this device only** (FR-1.2, Q-3).
 *
 * Supabase's default is `scope: 'global'`, which revokes the refresh token of
 * every session the user has: signing out on the laptop would log the phone
 * out too. FR-9.1 says a user is signed in on several devices at once, so
 * `'local'` — this session ends, the others keep theirs.
 *
 * Normally that is the whole story: `auth.signOut()` removes Supabase's own
 * session and fires `SIGNED_OUT`, and `useAuth` reacts to that event with the
 * session end in `resetClientState` (D-119, T5). This function's other job is
 * for when that does not happen (D-119 §19, QA-6):
 *
 * `GoTrueClient._signOut` reads the current session before it can revoke it
 * server-side (it needs the access token), and if that read itself fails —
 * a transient, retryable error from a slow or overloaded GoTrue is far more
 * likely under a full test suite's contention than running one spec alone —
 * `_signOut` returns an error **without ever removing its own session or
 * firing `SIGNED_OUT`**. Left alone, "Sign out" would then do nothing: no
 * event, no wipe, no cleared token, and a reload would sign the same user
 * straight back in. Any other failure from `auth.signOut()` — the network
 * revoke call itself erroring — already removed Supabase's session before
 * returning that error (every path through `_signOut` reaches
 * `_removeSession()` except the one above, for `scope: 'local'`), so forcing
 * it again below is a harmless, idempotent no-op in that case, not a second
 * code path this function has to tell apart from the first. Both an error
 * result and a thrown rejection from `auth.signOut()` are handled the same
 * way — nothing here should ever need `auth.signOut()` to keep its promise
 * about what it cleaned up.
 */
export async function signOutThisDevice({
  auth,
  endLocalSession,
  clearAuthStorage,
}: SignOutDeps): Promise<void> {
  const error = await callSignOut(auth);
  if (error !== null) {
    // A native shell's store clears asynchronously; the web's returns nothing, so no extra tick there.
    const cleared = clearAuthStorage();
    if (cleared) await cleared;
    await endLocalSession();
  }
}

async function callSignOut(auth: Pick<SupabaseClient['auth'], 'signOut'>): Promise<unknown> {
  try {
    const { error } = await auth.signOut({ scope: 'local' });
    return error;
  } catch (error) {
    return error;
  }
}
