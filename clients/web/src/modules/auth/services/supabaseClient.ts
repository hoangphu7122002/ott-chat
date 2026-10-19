import { createClient } from '@supabase/supabase-js';
import { getConfig } from '@web/configs';
import { createDefaultAuthStorage } from './authStorage';

/**
 * The one permitted direct Supabase call site (AGENTS.md rule 5): authentication
 * only. Everything else — every business call — goes through `/api/v1`.
 *
 * Session persistence is Supabase's own (it manages its localStorage key and
 * refresh internally); `TokenStorage` (D-97) is the separate, swappable piece
 * that mirrors just the access token for the future `/api/v1` client to attach
 * as an Authorization header.
 *
 * `auth.storage` is `authStorage` rather than the default (`localStorage`
 * untouched, QA-6): a plain passthrough for everything Supabase itself does,
 * but it also gives `signOut.ts` a way to remove Supabase's own session
 * record when its network `signOut()` call could not be trusted to have done
 * so — see `authStorage.ts`.
 */
export const authStorage = createDefaultAuthStorage();

export const supabase = createClient(getConfig().supabaseUrl, getConfig().supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storage: authStorage,
  },
});
