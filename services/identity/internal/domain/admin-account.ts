import type { AccountDeletion } from './account-deletion.js';

/**
 * An account as the admin app sees it (D-126): `auth.users` + `identity.profiles`
 * + whether a live `identity.admins` row exists. Read model; nothing here is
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
  readonly isAdmin: boolean;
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
