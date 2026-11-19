import type { AccountDeletion } from './account-deletion.js';
import type { RoleName } from './role.js';

/**
 * An account as the admin app sees it (D-126): `auth.users` + `identity.profiles`
 * + its live roles (`identity.account_roles`, D-161). Read model; nothing here is
 * ever constructed from a request.
 */
export interface AdminAccount {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  readonly createdAt: Date;
  /** When the lock ends; `null` when the account is not locked (a ban in the past is no lock). */
  readonly lockedUntil: Date | null;
  readonly deleted: boolean;
  /** Holds any live management role (D-161) — what `AdminChanged.isAdmin` says too. */
  readonly isAdmin: boolean;
  /** The live roles this build knows, by name. */
  readonly roles: readonly RoleName[];
  /** The deletion saga (D-147), or `null` when none was requested. */
  readonly deletion: AccountDeletion | null;
}

/** One page of accounts, newest first. `nextCursor` is opaque and `null` on the last page. */
export interface AdminAccountPage {
  readonly items: readonly AdminAccount[];
  readonly nextCursor: string | null;
}

/** `limit` bounds of `GET /admin/users`. */
export const ADMIN_ACCOUNT_PAGE_DEFAULT = 50;
export const ADMIN_ACCOUNT_PAGE_MAX = 100;
/** A reason is free text; longer than this is a mistake, not a reason. */
export const ADMIN_REASON_MAX_LENGTH = 500;
