import type { AdminMeDto } from '@identity/contract/api/admin';
import type { ApiResult } from '@admin/api/errors';

/**
 * Where the person is between "opened the app" and "inside it". The screen is a
 * pure function of this, so each branch is a state, not an `if` buried in JSX.
 */
export type AuthState =
  | { readonly status: 'restoring' }
  | { readonly status: 'signed-out'; readonly reason?: 'expired' }
  | { readonly status: 'checking' }
  | { readonly status: 'admin'; readonly me: AdminMeDto }
  | { readonly status: 'not-admin' }
  | { readonly status: 'error' };

/** What `GET /admin/me` said, as a state. 200 → admin, 403 → not an admin, 401 → sign in again, else error. */
export function classifyAdminMe(result: ApiResult<AdminMeDto>): AuthState {
  if (result.ok) return { status: 'admin', me: result.value };
  switch (result.error.status) {
    case 403:
      return { status: 'not-admin' };
    case 401:
      return { status: 'signed-out', reason: 'expired' };
    default:
      // No status means the server was never reached: retryable, and not a verdict on the account.
      return { status: 'error' };
  }
}

/**
 * The guard: ask `/admin/me`, and on a 401 end the local session before saying
 * "signed out", so a dead token is not kept and retried. A 403 keeps the
 * session (the person can read the "not an admin" screen and sign out).
 */
export async function checkAccess(
  getMe: () => Promise<ApiResult<AdminMeDto>>,
  endSession: () => Promise<void>,
): Promise<AuthState> {
  const state = classifyAdminMe(await getMe());
  if (state.status === 'signed-out') await endSession();
  return state;
}
