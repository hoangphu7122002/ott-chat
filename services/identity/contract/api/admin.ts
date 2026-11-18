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

/**
 * `GET /api/v1/admin/admins` — admin only (D-154). Every live administrator,
 * oldest grant first.
 */
export interface AdminEntryDto {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  /** ISO time this grant began. */
  readonly since: string;
  /** Email of the admin who granted it, or null when it was added by hand (psql, the seed). */
  readonly grantedByEmail: string | null;
}

export interface AdminEntryListDto {
  readonly items: readonly AdminEntryDto[];
}

/**
 * `POST /api/v1/admin/admins` `{ email }` → 200 `AdminGrantDto` (D-154). Grants
 * admin to an **existing** account found by email (case-insensitive); 404 when
 * no account has it — an account is never created here — and 400 for something
 * that is not an address. Idempotent: someone already an admin answers 200 with
 * `alreadyAdmin: true` and writes nothing. A previously revoked admin is revived.
 * Audited in `identity.admin_audit` (`grant`).
 */
export interface AdminGrantRequest {
  readonly email: string;
}

export interface AdminGrantDto {
  readonly admin: AdminEntryDto;
  readonly alreadyAdmin: boolean;
}

/**
 * `DELETE /api/v1/admin/admins/:userId` → 204 (D-154). Soft-deletes the grant.
 * 409 CONFLICT when `userId` is the caller (an admin cannot revoke themself) or
 * the only remaining admin; 404 when `userId` is no live admin. Audited
 * (`revoke`). A token already issued stops working at once: the gate reads the
 * row on every request (D-125).
 */
