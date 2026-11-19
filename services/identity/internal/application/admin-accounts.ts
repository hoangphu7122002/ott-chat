import { err, notFound, type AppError, type Result } from '@ott/kernel';
import type { AdminAccountPage } from '@identity/domain/admin-account.js';
import {
  checkAccountAction,
  SUPERADMIN_PROTECTED,
  type Permission,
  type RoleName,
} from '@identity/domain/role.js';
import type { AdminAccountRepository, AdminDirectory } from './ports.js';

/** D-126: every account, newest first. Shape of `q`, `limit` and `cursor` is the caller's to validate. */
export const listAdminAccounts = (
  ports: { adminAccounts: AdminAccountRepository },
  input: { readonly q: string | null; readonly limit: number; readonly cursor: string | null },
): Promise<Result<AdminAccountPage, AppError>> =>
  ports.adminAccounts.list(input.q, input.limit, input.cursor);

type TargetPorts = { adminAccounts: AdminAccountRepository; admins: AdminDirectory };

/**
 * The rules every action on an account shares (lock, unlock, delete), decided
 * by `checkAccountAction` (domain/role.ts, D-161): never yourself, never a
 * superadmin, never anyone holding a role; an unknown user is NOT_FOUND.
 * Resolved before any write. A refusal on a superadmin is audited (`refused`).
 */
export const checkAdminTarget = async (
  ports: TargetPorts,
  input: {
    readonly actorId: string;
    readonly actorRoles: readonly RoleName[];
    readonly targetId: string;
    readonly permission: Permission;
    readonly what: 'lock' | 'unlock' | 'delete';
  },
): Promise<Result<void, AppError>> => {
  const target = await ports.adminAccounts.find(input.targetId);
  if (!target.ok) return target;
  if (target.value === null) return err(notFound('user'));
  const allowed = checkAccountAction({ ...input, targetRoles: target.value.roles });
  if (!allowed.ok && allowed.error.detail?.['reason'] === SUPERADMIN_PROTECTED) {
    const audited = await ports.admins.auditRefusal(input.actorId, input.targetId, input.what);
    if (!audited.ok) return audited;
  }
  return allowed;
};

export const lockAccount = async (
  ports: TargetPorts,
  input: {
    readonly actorId: string;
    readonly actorRoles: readonly RoleName[];
    readonly targetId: string;
    readonly reason: string | null;
  },
): Promise<Result<void, AppError>> => {
  const allowed = await checkAdminTarget(ports, { ...input, permission: 'accounts.lock', what: 'lock' });
  if (!allowed.ok) return allowed;
  return ports.adminAccounts.lock(input.actorId, input.targetId, input.reason);
};

export const unlockAccount = async (
  ports: TargetPorts,
  input: { readonly actorId: string; readonly actorRoles: readonly RoleName[]; readonly targetId: string },
): Promise<Result<void, AppError>> => {
  const allowed = await checkAdminTarget(ports, { ...input, permission: 'accounts.lock', what: 'unlock' });
  if (!allowed.ok) return allowed;
  return ports.adminAccounts.unlock(input.actorId, input.targetId);
};
