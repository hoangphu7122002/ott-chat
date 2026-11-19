import type { SupabaseClient } from '@supabase/supabase-js';
import { toCodeRequestOutcome } from '@web/modules/auth/model/googleCode';
import type { CodeRequestOutcome } from '@web/modules/auth/model/googleCode';

/**
 * Asks Supabase to email a 6-digit code to an address that **already has an
 * account** — `shouldCreateUser: false`. This is the code after Google (D-155):
 * Google's sign-in made the user row, so a code here never needs to make one,
 * and a typo or a deleted account must not quietly create a second.
 *
 * (The emailed-code link on the password screen is a different call:
 * `useAuth.requestEmailOtp` keeps `shouldCreateUser: true`, D-146.)
 *
 * Never throws: a request that did not get through is a `network` outcome.
 */
export async function requestCodeForExistingAccount(
  auth: Pick<SupabaseClient['auth'], 'signInWithOtp'>,
  email: string,
): Promise<CodeRequestOutcome> {
  try {
    const { error } = await auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    return toCodeRequestOutcome(error);
  } catch {
    return { ok: false, reason: 'network' };
  }
}
