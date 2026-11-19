import { err, invalid, ok, type AppError, type RateLimiter, type Result } from '@ott/kernel';
import {
  ROLE_AUDIT_PAGE_DEFAULT,
  ROLE_AUDIT_PAGE_MAX,
  type RoleAuditPage,
} from '@identity/domain/admin-audit.js';
import type { AdminEntry, AdminGrant } from '@identity/domain/admin-roster.js';
import { createEmail } from '@identity/domain/email.js';
import { checkManageable, isRoleName, type RoleName } from '@identity/domain/role.js';
import type { AdminDirectory } from './ports.js';
import { IdentityRate, takeRate } from './rate-rules.js';

/**
 * D-154, D-161 — who manages the system. The use cases behind
 * `GET|POST /admin/admins` and `DELETE /admin/admins/:userId`. The handler has
 * read the caller's roles live (`authorize`); the rule of who may grant or
 * revoke what is `checkRoleChange` (domain/role.ts), applied here before
 * anything is written and again by the store with the target's grants locked.
 */
type Ports = { admins: AdminDirectory; limiter?: RateLimiter | undefined };

interface Actor {
  readonly actorId: string;
  readonly actorRoles: readonly RoleName[];
}

export const listAdmins = (ports: Pick<Ports, 'admins'>): Promise<Result<AdminEntry[], AppError>> =>
  ports.admins.list();

/** `role` from a request: absent means `admin`; an unknown name is INVALID. */
export const parseRole = (value: string | null | undefined): Result<RoleName, AppError> => {
  if (value === null || value === undefined || value === '') return ok('admin');
  return isRoleName(value) ? ok(value) : err(invalid(`unknown role ${value}`));
};

/**
 * Grants `role` to the existing account with this email. FORBIDDEN when the
 * actor may not manage `role` — always for `superadmin` (D-161). INVALID for
 * something that is not an address, NOT_FOUND when no account has it (an account is never
 * created from here), success without a write for a role already held. Limited
 * per caller (`identity.adminChange`).
 */
export const grantRole = async (
  ports: Ports,
  input: Actor & { readonly email: string; readonly role: RoleName },
): Promise<Result<AdminGrant, AppError>> => {
  const email = createEmail(input.email);
  if (!email.ok) return email;
  const allowed = checkManageable(input.actorRoles, input.role);
  if (!allowed.ok) return allowed;
  const limited = await takeRate(ports.limiter, IdentityRate.adminChange, input.actorId);
  if (!limited.ok) return limited;
  return ports.admins.grant({
    actorId: input.actorId,
    actorRoles: input.actorRoles,
    role: input.role,
    email: email.value.value,
  });
};

/**
 * Revokes `role` from `targetId`. FORBIDDEN before anything is read when the
 * actor may not manage `role`; yourself (CONFLICT `SELF`) and a superadmin
 * (CONFLICT `SUPERADMIN_PROTECTED`, audited as `refused`) are decided by the
 * store with the target's grants locked.
 */
export const revokeRole = async (
  ports: Ports,
  input: Actor & { readonly targetId: string; readonly role: RoleName },
): Promise<Result<void, AppError>> => {
  const allowed = checkManageable(input.actorRoles, input.role);
  if (!allowed.ok) return allowed;
  const limited = await takeRate(ports.limiter, IdentityRate.adminChange, input.actorId);
  if (!limited.ok) return limited;
  return ports.admins.revoke({
    actorId: input.actorId,
    actorRoles: input.actorRoles,
    role: input.role,
    targetId: input.targetId,
  });
};

/**
 * Sets exactly which manageable roles `targetId` holds — the "edit admin"
 * action (D-161). Every requested name must be a role the actor may manage
 * (FORBIDDEN otherwise, before anything is read): nobody sets `superadmin`.
 * The store applies `checkRoleChange` to every change, so a superadmin target
 * (CONFLICT `SUPERADMIN_PROTECTED`) and yourself (CONFLICT `SELF`) are refused.
 * An empty list removes every manageable role — the account itself stays.
 */
export const setRoles = async (
  ports: Ports,
  input: Actor & { readonly targetId: string; readonly roles: readonly string[] },
): Promise<Result<AdminEntry | null, AppError>> => {
  const roles: RoleName[] = [];
  for (const name of input.roles) {
    const role = parseRole(name);
    if (!role.ok) return role;
    const allowed = checkManageable(input.actorRoles, role.value);
    if (!allowed.ok) return allowed;
    if (!roles.includes(role.value)) roles.push(role.value);
  }
  const limited = await takeRate(ports.limiter, IdentityRate.adminChange, input.actorId);
  if (!limited.ok) return limited;
  return ports.admins.setRoles({
    actorId: input.actorId,
    actorRoles: input.actorRoles,
    targetId: input.targetId,
    roles,
  });
};

/** The role audit trail, newest first (D-161). `limit` 1–100, default 50; the cursor is opaque. */
export const listRoleAudit = (
  ports: Pick<Ports, 'admins'>,
  input: { readonly limit: number | null; readonly cursor: string | null },
): Promise<Result<RoleAuditPage, AppError>> => {
  const limit = input.limit ?? ROLE_AUDIT_PAGE_DEFAULT;
  if (!Number.isInteger(limit) || limit < 1 || limit > ROLE_AUDIT_PAGE_MAX) {
    return Promise.resolve(err(invalid(`limit must be 1-${ROLE_AUDIT_PAGE_MAX}`)));
  }
  return ports.admins.roleAudit(limit, input.cursor);
};
