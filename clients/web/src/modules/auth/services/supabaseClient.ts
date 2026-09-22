import { createClient } from '@supabase/supabase-js';
import { getConfig } from '@web/configs';

/**
 * The one permitted direct Supabase call site (AGENTS.md rule 5): authentication
 * only. Everything else — every business call — goes through `/api/v1`.
 *
 * Session persistence is Supabase's own (it manages its localStorage key and
 * refresh internally); `TokenStorage` (D-97) is the separate, swappable piece
 * that mirrors just the access token for the future `/api/v1` client to attach
 * as an Authorization header.
 */
export const supabase = createClient(getConfig().supabaseUrl, getConfig().supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});
