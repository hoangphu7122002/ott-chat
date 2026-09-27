import { supabase } from './supabaseClient';

/**
 * FR-1.8 / UC-01 3a — "token expired → 401; the client refreshes and retries".
 * Asks Supabase Auth for a new access token with the refresh token it already
 * holds (rule 5's one permitted direct call). `null` when there is no session
 * left to refresh — the caller then surfaces the 401 as it was.
 */
export async function refreshAccessToken(): Promise<string | null> {
  const { data, error } = await supabase.auth.refreshSession();
  if (error !== null || data.session === null) return null;
  return data.session.access_token;
}
