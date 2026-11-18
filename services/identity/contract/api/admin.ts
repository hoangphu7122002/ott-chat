import type { AccountDeletionDto } from './account-deletion.js';

/**
 * `GET /api/v1/admin/me` — "am I an admin?" for the admin app (D-125).
 * 200 `AdminMeDto` for a live row in `identity.admins`; 403 FORBIDDEN for any
 * other signed-in user; 401 without a valid token. The admin app shows its
 * screens only after a 200.
 */
export interface AdminMeDto {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
}

/**
 * `GET /api/v1/admin/users?q=&limit=&cursor=` — admin only (D-126). Every
 * account, newest first, including locked and deleted ones (they carry a
 * status, not an absence). `q` matches email or display name, accent-insensitive,
 * and is optional. `limit` is 1–100 (default 50); `nextCursor` is opaque.
 */
export interface AdminUserDto {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  readonly createdAt: string;
  /** ISO time the lock ends, or null when the account is not locked. */
  readonly lockedUntil: string | null;
  readonly deleted: boolean;
  readonly isAdmin: boolean;
  /** The deletion saga (FR-1.12), or null when none was ever requested. */
  readonly deletion: AccountDeletionDto | null;
}

export interface AdminUserPageDto {
  readonly items: readonly AdminUserDto[];
  readonly nextCursor: string | null;
}

/**
 * `POST /api/v1/admin/users/:userId/lock` `{ reason? }` → 204, and
 * `POST /api/v1/admin/users/:userId/unlock` → 204 (D-126). Lock sets
 * `auth.users.banned_until`, so a locked account can neither sign in nor
 * refresh its token. An access token already issued stays valid until it
 * expires (at most one hour). An admin cannot lock themself or another
 * admin (409 CONFLICT). An unknown user gives 404. Both write `identity.admin_audit`.
 */
export interface AdminLockRequest {
  readonly reason?: string;
}
