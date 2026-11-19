import type { AccountDeletionDto } from './account-deletion.js';

/**
 * A management role (D-161). Additive: an account holds zero or more. "user"
 * is the baseline and never listed. A role includes every lower-ranked one:
 * superadmin > admin. `superadmin` is made only by an operator, never here.
 */
export type AdminRole = 'admin' | 'superadmin';

/** What a role permits (D-161). The admin app decides what to show from these, never from role names. */
export type AdminPermission =
  | 'admin.access'
  | 'accounts.view'
  | 'accounts.lock'
  | 'accounts.delete'
  | 'moderation.review'
  | 'stats.view'
  | 'roles.view'
  | 'roles.manage'
  | 'audit.view';

/**
 * `GET /api/v1/admin/me` — "may I use the admin app, and what may I do?"
 * (D-125, D-161). 200 `AdminMeDto` for a caller holding any role; 403
 * FORBIDDEN for any other signed-in user; 401 without a valid token. Read live
 * on every request: the token carries no role.
 */
export interface AdminMeDto {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  readonly roles: readonly AdminRole[];
  /** Every permission the roles carry, lower ranks included. */
  readonly permissions: readonly AdminPermission[];
  /** The roles this caller may grant and revoke: ranked strictly below their own. Empty for an admin. */
  readonly manageableRoles: readonly AdminRole[];
}

/**
 * The `detail.reason` of an error from an admin route, when there is one (D-161):
 * - `SUPERADMIN_PROTECTED` (409) — the target is a superadmin; nobody may lock,
 *   unlock, delete or change their roles, themselves included.
 * - `ROLE_NOT_MANAGEABLE` (403) — the caller may not grant or revoke that role.
 * - `SELF` (409) — the caller named themself.
 * - `HOLDS_ROLE` (409) — the target holds a role; revoke it first.
 */
export type AdminErrorReason = 'SUPERADMIN_PROTECTED' | 'ROLE_NOT_MANAGEABLE' | 'SELF' | 'HOLDS_ROLE';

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
  /** Holds any role (D-161). */
  readonly isAdmin: boolean;
  /** The roles held; empty for a plain user. */
  readonly roles: readonly AdminRole[];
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
 * expires (at most one hour). Nobody can lock or unlock themself, anyone
 * holding a role (409 `HOLDS_ROLE`) or a superadmin (409
 * `SUPERADMIN_PROTECTED`). An unknown user gives 404. Both write `identity.admin_audit`.
 */
export interface AdminLockRequest {
  readonly reason?: string;
}

/** One live grant of one role (D-161). */
export interface AdminRoleGrantDto {
  readonly role: AdminRole;
  /** ISO time the grant began. */
  readonly since: string;
  /** Email of who granted it, or null for an operator (migration, script, seed). */
  readonly grantedByEmail: string | null;
}

/**
 * `GET /api/v1/admin/admins` — needs `roles.view` (D-154, D-161). Everyone
 * holding a role, earliest grant first.
 */
export interface AdminEntryDto {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  /** Every live grant, oldest first; never empty. */
  readonly roles: readonly AdminRoleGrantDto[];
  /** ISO time their earliest grant began. */
  readonly since: string;
  /** Who made that earliest grant, or null for an operator. */
  readonly grantedByEmail: string | null;
}

export interface AdminEntryListDto {
  readonly items: readonly AdminEntryDto[];
}

/**
 * `POST /api/v1/admin/admins` `{ email, role? }` → 200 `AdminGrantDto` (D-154,
 * D-161). Needs `roles.manage` and `role` (default `admin`) ranked strictly
 * below the caller's own: 403 `ROLE_NOT_MANAGEABLE` otherwise — always for
 * `superadmin`. Grants it to an **existing** account found by email
 * (case-insensitive); 404 when no account has it — an account is never created
 * here — and 400 for something that is not an address or an unknown role. 409
 * for yourself or a superadmin. Idempotent: a role already held answers 200
 * with `alreadyAdmin: true` and writes nothing. Audited (`grant_role`).
 */
export interface AdminGrantRequest {
  readonly email: string;
  readonly role?: AdminRole;
}

export interface AdminGrantDto {
  readonly admin: AdminEntryDto;
  readonly alreadyAdmin: boolean;
}

/**
 * `DELETE /api/v1/admin/admins/:userId?role=admin` → 204 (D-154, D-161).
 * Revokes one role (default `admin`). Same permission rule as the grant (403
 * `ROLE_NOT_MANAGEABLE`); 409 `SELF` for the caller and 409
 * `SUPERADMIN_PROTECTED` for a superadmin; 404 when `userId` does not hold the
 * role. Audited (`revoke_role`). identity's routes stop admitting them at once
 * (roles are read on every request); chat's and analytics' follow one outbox
 * run later (`AdminChanged`).
 */

/**
 * `PUT /api/v1/admin/admins/:userId/roles` `{ roles }` → 200 `AdminSetRolesDto`
 * (D-161) — "edit admin". Sets exactly which of the roles the caller may manage
 * the account holds: missing ones are granted, extra ones revoked, each audited
 * (`grant_role` / `revoke_role`), in one transaction. Needs `roles.manage`;
 * every name must be one the caller may manage (403 `ROLE_NOT_MANAGEABLE` —
 * always for `superadmin`), 400 for an unknown name. 409 `SELF` for the caller,
 * 409 `SUPERADMIN_PROTECTED` for a superadmin, 404 for no live account. `[]`
 * removes every role; the account itself is never touched.
 */
export interface AdminSetRolesRequest {
  readonly roles: readonly AdminRole[];
}

export interface AdminSetRolesDto {
  /** The entry afterwards; null when no role is left. */
  readonly admin: AdminEntryDto | null;
}

/** An action in the role audit trail (D-161). `grant`/`revoke` are rows from before roles (always `admin`). */
export type RoleAuditAction = 'grant' | 'revoke' | 'grant_role' | 'revoke_role' | 'refused';

/**
 * `GET /api/v1/admin/role-audit?limit=&cursor=` → 200 `RoleAuditPageDto`
 * (D-161). Needs `audit.view` (superadmin). Role changes and refused attempts
 * on a superadmin from `identity.admin_audit`, newest first. `limit` 1–100
 * (default 50); `nextCursor` is opaque and null on the last page. Read-only.
 */
export interface RoleAuditEntryDto {
  readonly id: string;
  /** ISO time. */
  readonly at: string;
  readonly action: RoleAuditAction;
  /** The role changed; null on old rows (always `admin`). */
  readonly role: string | null;
  readonly actorId: string;
  /** Null for an operator, or an account that is gone. */
  readonly actorEmail: string | null;
  readonly targetId: string;
  readonly targetEmail: string | null;
  /** For `refused`: what was attempted. */
  readonly reason: string | null;
}

export interface RoleAuditPageDto {
  readonly items: readonly RoleAuditEntryDto[];
  readonly nextCursor: string | null;
}
