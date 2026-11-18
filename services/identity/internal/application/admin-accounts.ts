import { appError, err, ErrorCode, notFound, ok, type AppError, type Result } from '@ott/kernel';
import type { AdminAccountPage } from '@identity/domain/admin-account.js';
import type { AdminAccountRepository } from './ports.js';

/** D-126: every account, newest first. Shape of `q`, `limit` and `cursor` is the caller's to validate. */
export const listAdminAccounts = (
  ports: { adminAccounts: AdminAccountRepository },
  input: { readonly q: string | null; readonly limit: number; readonly cursor: string | null },
): Promise<Result<AdminAccountPage, AppError>> =>
  ports.adminAccounts.list(input.q, input.limit, input.cursor);

/**
 * The rules both actions share: an admin never acts on themself or on another
 * admin (CONFLICT), and an unknown user is NOT_FOUND. Resolved before any write.
 */
export const checkAdminTarget = async (
  ports: { adminAccounts: AdminAccountRepository },
  actorId: string,
  targetId: string,
): Promise<Result<void, AppError>> => {
  if (actorId === targetId) return err(appError(ErrorCode.Conflict, 'you cannot do this to yourself'));
  const target = await ports.adminAccounts.find(targetId);
  if (!target.ok) return target;
  if (target.value === null) return err(notFound('user'));
  if (target.value.isAdmin) return err(appError(ErrorCode.Conflict, 'you cannot do this to an admin'));
  return ok(undefined);
};

export const lockAccount = async (
  ports: { adminAccounts: AdminAccountRepository },
  input: { readonly actorId: string; readonly targetId: string; readonly reason: string | null },
): Promise<Result<void, AppError>> => {
  const allowed = await checkAdminTarget(ports, input.actorId, input.targetId);
  if (!allowed.ok) return allowed;
  return ports.adminAccounts.lock(input.actorId, input.targetId, input.reason);
};

export const unlockAccount = async (
  ports: { adminAccounts: AdminAccountRepository },
  input: { readonly actorId: string; readonly targetId: string },
): Promise<Result<void, AppError>> => {
  const allowed = await checkAdminTarget(ports, input.actorId, input.targetId);
  if (!allowed.ok) return allowed;
  return ports.adminAccounts.unlock(input.actorId, input.targetId);
};
