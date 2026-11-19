import { appError, err, ErrorCode, forbidden, ok, type AppError, type Result } from '@ott/kernel';

/**
 * D-161 — roles and what they permit. The one place that says so.
 *
 * Roles are **additive**: an account holds zero or more of them
 * (`identity.account_roles`). "user" is the baseline everyone has; it is never
 * stored and grants nothing here. A role includes every role ranked below it,
 * so a superadmin can do everything an admin can.
 *
 * Guards ask `can(roles, permission)`, never "is this an admin". Adding a role
 * is one entry below — for example a moderator who may only review flagged
 * messages:
 *
 *     moderator: { rank: 10, assignable: true, permissions: ['admin.access', 'moderation.review'] },
 *
 * (and its name added to `ROLE_NAMES`). Every guard and the rank rule then
 * know it; the database needs nothing (D-105). Note that chat and analytics only
 * see "holds any role" (`AdminChanged.isAdmin`), so a role that must NOT see
 * statistics or moderation needs that event widened first.
 */
export const ROLE_NAMES = ['admin', 'superadmin'] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

export const PERMISSIONS = [
  /** Use the admin app at all (`GET /admin/me`). */
  'admin.access',
  /** See every account (`GET /admin/users`). */
  'accounts.view',
  /** Lock and unlock an account (D-126). */
  'accounts.lock',
  /** Delete an account (FR-1.11). */
  'accounts.delete',
  /** Review flagged messages (enforced by chat on its projection). */
  'moderation.review',
  /** Read the statistics (enforced by analytics on its projection). */
  'stats.view',
  /** See who holds which role (`GET /admin/admins`). */
  'roles.view',
  /** Grant and revoke roles ranked below your own. */
  'roles.manage',
  /** Read the audit trail of role changes (`GET /admin/role-audit`). */
  'audit.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

interface RoleDefinition {
  /** Higher outranks lower and includes everything it permits. */
  readonly rank: number;
  /** Whether any endpoint may ever grant it. `false` = an operator only (bootstrap). */
  readonly assignable: boolean;
  /** What this role adds on top of every role ranked below it. */
  readonly permissions: readonly Permission[];
}

export const ROLES: Readonly<Record<RoleName, RoleDefinition>> = {
  admin: {
    rank: 20,
    assignable: true,
    permissions: [
      'admin.access',
      'accounts.view',
      'accounts.lock',
      'accounts.delete',
      'moderation.review',
      'stats.view',
      'roles.view',
    ],
  },
  superadmin: { rank: 30, assignable: false, permissions: ['roles.manage', 'audit.view'] },
};

export const isRoleName = (value: string): value is RoleName =>
  (ROLE_NAMES as readonly string[]).includes(value);

/** Names read from the database that this build does not know are ignored — fail closed. */
export const knownRoles = (names: readonly string[]): RoleName[] =>
  ROLE_NAMES.filter((name) => names.includes(name));

/** The highest rank held; 0 for a plain user. */
export const rankOf = (roles: readonly RoleName[]): number =>
  roles.reduce((max, role) => Math.max(max, ROLES[role].rank), 0);

/** Every permission the roles carry, including those of every lower-ranked role. Sorted. */
export const permissionsOf = (roles: readonly RoleName[]): Permission[] => {
  const rank = rankOf(roles);
  if (rank === 0) return [];
  const granted = new Set<Permission>();
  for (const name of ROLE_NAMES) {
    if (ROLES[name].rank <= rank) for (const p of ROLES[name].permissions) granted.add(p);
  }
  return PERMISSIONS.filter((p) => granted.has(p));
};

export const can = (roles: readonly RoleName[], permission: Permission): boolean =>
  permissionsOf(roles).includes(permission);

export const isSuperadmin = (roles: readonly RoleName[]): boolean => roles.includes('superadmin');

/** The reason in `AppError.detail` when the target is a superadmin. */
export const SUPERADMIN_PROTECTED = 'SUPERADMIN_PROTECTED';

export const superadminProtected = (what: string): AppError =>
  appError(ErrorCode.Conflict, `a superadmin cannot be ${what}`, { reason: SUPERADMIN_PROTECTED });

/**
 * The roles `actor` may grant or revoke: holds `roles.manage`, and only roles
 * that are assignable and ranked **strictly below** the actor's own. Nobody may
 * grant their own rank or above — a superadmin cannot make a superadmin.
 */
export const manageableRoles = (actor: readonly RoleName[]): RoleName[] => {
  if (!can(actor, 'roles.manage')) return [];
  const rank = rankOf(actor);
  return ROLE_NAMES.filter((name) => ROLES[name].assignable && ROLES[name].rank < rank);
};

/** FORBIDDEN `ROLE_NOT_MANAGEABLE` unless `role` is in `manageableRoles(actorRoles)`. */
export const checkManageable = (actorRoles: readonly RoleName[], role: RoleName): Result<void, AppError> =>
  manageableRoles(actorRoles).includes(role)
    ? ok(undefined)
    : err(
        appError(ErrorCode.Forbidden, `you may not grant or revoke the role ${role}`, {
          reason: 'ROLE_NOT_MANAGEABLE',
        }),
      );

/**
 * The one rule for a role change (D-161), grant or revoke:
 * - FORBIDDEN (`ROLE_NOT_MANAGEABLE`) unless `role` is in `manageableRoles(actor)`;
 * - CONFLICT `SUPERADMIN_PROTECTED` when the target is a superadmin, whatever
 *   role is being granted or revoked — themselves included;
 * - CONFLICT `SELF` for yourself: nobody changes their own roles.
 */
export const checkRoleChange = (input: {
  readonly actorId: string;
  readonly actorRoles: readonly RoleName[];
  readonly targetId: string;
  readonly targetRoles: readonly RoleName[];
  readonly role: RoleName;
}): Result<void, AppError> => {
  const manageable = checkManageable(input.actorRoles, input.role);
  if (!manageable.ok) return manageable;
  if (isSuperadmin(input.targetRoles)) return err(superadminProtected('changed'));
  if (input.actorId === input.targetId) {
    return err(appError(ErrorCode.Conflict, 'you cannot change your own roles', { reason: 'SELF' }));
  }
  return ok(undefined);
};

/**
 * Who an admin action on an account (lock, unlock, delete — D-126, FR-1.11) may
 * target: never yourself, never a superadmin (not even by a superadmin), and
 * never anyone holding a role — revoke it first (D-154). FORBIDDEN without the
 * permission the action needs.
 */
export const checkAccountAction = (input: {
  readonly actorId: string;
  readonly actorRoles: readonly RoleName[];
  readonly targetId: string;
  readonly targetRoles: readonly RoleName[];
  readonly permission: Permission;
  readonly what: string;
}): Result<void, AppError> => {
  if (!can(input.actorRoles, input.permission)) return err(forbidden(`you may not ${input.what} accounts`));
  if (isSuperadmin(input.targetRoles)) return err(superadminProtected(input.what));
  if (input.actorId === input.targetId) {
    return err(appError(ErrorCode.Conflict, 'you cannot do this to yourself', { reason: 'SELF' }));
  }
  if (input.targetRoles.length > 0) {
    return err(appError(ErrorCode.Conflict, 'you cannot do this to an admin', { reason: 'HOLDS_ROLE' }));
  }
  return ok(undefined);
};
