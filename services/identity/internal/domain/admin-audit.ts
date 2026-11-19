/**
 * What an admin did to an account, as `identity.admin_audit.action` records it
 * (D-126). The list lives here, not in a CHECK constraint (D-105).
 *
 * - `grant_role`, `revoke_role` (D-161): a role changed; the row's `role` says which.
 * - `refused` (D-161): an attempt on a superadmin was refused; `reason` says what was attempted.
 * - `grant`, `revoke` (D-154): the same, before roles existed — old rows only.
 */
export const ADMIN_AUDIT_ACTIONS = [
  'lock',
  'unlock',
  'delete',
  'grant',
  'revoke',
  'grant_role',
  'revoke_role',
  'refused',
] as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];

export const isAdminAuditAction = (value: string): value is AdminAuditAction =>
  (ADMIN_AUDIT_ACTIONS as readonly string[]).includes(value);

/** The actions the role audit view lists (D-161): role changes, old and new, and refusals. */
export const ROLE_AUDIT_ACTIONS = [
  'grant',
  'revoke',
  'grant_role',
  'revoke_role',
  'refused',
] as const satisfies readonly AdminAuditAction[];
export type RoleAuditAction = (typeof ROLE_AUDIT_ACTIONS)[number];

export const isRoleAuditAction = (value: string): value is RoleAuditAction =>
  (ROLE_AUDIT_ACTIONS as readonly string[]).includes(value);

/** One row of the role audit view. Read model. */
export interface RoleAuditEntry {
  readonly id: string;
  readonly at: Date;
  readonly action: RoleAuditAction;
  /** The role granted or revoked; `null` on old `grant`/`revoke` rows (always `admin`). */
  readonly role: string | null;
  readonly actorId: string;
  /** `null` for an operator (the nil uuid) or an account that is gone. */
  readonly actorEmail: string | null;
  readonly targetId: string;
  readonly targetEmail: string | null;
  readonly reason: string | null;
}

export interface RoleAuditPage {
  readonly items: readonly RoleAuditEntry[];
  readonly nextCursor: string | null;
}

export const ROLE_AUDIT_PAGE_DEFAULT = 50;
export const ROLE_AUDIT_PAGE_MAX = 100;
