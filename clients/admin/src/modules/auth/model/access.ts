import type { AdminMeDto, AdminPermission } from '@identity/contract/api/admin';
import type { ApiResult } from '@admin/api/errors';
import type { AwaitingCode } from './googleCode';

/**
 * Where the person is between "opened the app" and "inside it". The screen is a
 * pure function of this, so each branch is a state, not an `if` buried in JSX.
 */
export type AuthState =
  | { readonly status: 'restoring' }
  | { readonly status: 'signed-out'; readonly reason?: 'expired' | 'oauth-failed' }
  /**
   * Google returned a session and it was discarded; a code was emailed and only
   * the session its entry creates counts (D-155). Draws the sign-in page, on the code step.
   */
  | ({ readonly status: 'awaiting-code' } & AwaitingCode)
  | { readonly status: 'checking' }
  | { readonly status: 'admin'; readonly me: AdminMeDto }
  /** `email` is the account that was refused, so the person can tell an admin which one to grant. */
  | { readonly status: 'not-admin'; readonly email?: string }
  | { readonly status: 'error' };

/** What the app draws for each state. Only `app` shows anything of the admin app. */
export type Screen = 'checking' | 'sign-in' | 'not-admin' | 'error' | 'app';

/**
 * What the caller may do, as `/admin/me` listed it (D-161). The page uses it only
 * to decide what to offer: every request is checked again by the server, by
 * the same permission. Never a role name: a role is what grants permissions.
 */
export function can(me: Pick<AdminMeDto, 'permissions'>, permission: AdminPermission): boolean {
  return me.permissions.includes(permission);
}

/** The app's sections, and the permission each needs to be shown (D-161). */
export const SECTION_PERMISSION = {
  dashboard: 'stats.view',
  users: 'stats.view',
  accounts: 'accounts.view',
  moderation: 'moderation.review',
  /** D-187 — editing the banned terms is moderation work, so it needs the same permission. */
  bannedTerms: 'moderation.review',
  admins: 'roles.view',
} as const satisfies Record<string, AdminPermission>;

export type SectionId = keyof typeof SECTION_PERMISSION;

/** The sections this caller may open, in nav order. */
export function sectionsFor(me: Pick<AdminMeDto, 'permissions'>): SectionId[] {
  return (Object.keys(SECTION_PERMISSION) as SectionId[]).filter((id) => can(me, SECTION_PERMISSION[id]));
}

/**
 * The guard's one decision, as data: **only `admin` — a 200 from `/admin/me`
 * that lists `admin.access` — reaches the app.** Restoring, checking, signed
 * out, refused and failed all draw something else, so no admin screen mounts
 * (and so no admin request is made) before the server has said yes.
 */
export function screenFor(state: AuthState): Screen {
  switch (state.status) {
    case 'restoring':
    case 'checking':
      return 'checking';
    case 'signed-out':
    case 'awaiting-code':
      return 'sign-in';
    case 'not-admin':
      return 'not-admin';
    case 'error':
      return 'error';
    case 'admin':
      return can(state.me, 'admin.access') ? 'app' : 'not-admin';
  }
}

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

const EMAIL_MAX_LENGTH = 254;
const EMAIL_LOCAL_MAX_LENGTH = 64;
const LOCAL_PART_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_PATTERN = /^(?:[a-z]{2,}|xn--[a-z0-9]+)$/;

/**
 * Mirrors `services/identity/internal/domain/email.ts` and
 * `clients/web/src/modules/auth/model/rules.ts` (FR-1.2).
 */
export function isValidAdminEmail(input: string): boolean {
  const normalised = input.trim().toLowerCase();
  if (normalised.length === 0 || normalised.length > EMAIL_MAX_LENGTH) return false;
  const parts = normalised.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (local === undefined || domain === undefined) return false;
  if (local.length === 0 || local.length > EMAIL_LOCAL_MAX_LENGTH) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!LOCAL_PART_PATTERN.test(local)) return false;

  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!DOMAIN_LABEL_PATTERN.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  return tld !== undefined && TLD_PATTERN.test(tld);
}

export function canSubmitAdminSignIn(email: string, password: string): boolean {
  return isValidAdminEmail(email) && password.length > 0;
}
