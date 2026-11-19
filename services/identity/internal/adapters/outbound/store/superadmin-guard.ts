import type { AppError } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import { superadminProtected } from '@identity/domain/role.js';

/**
 * D-161. The SQLSTATE the database's superadmin triggers raise
 * (migration 20261119120000_identity_account_roles.sql). The service refuses
 * first; this is what a request that slipped past it gets: a 409 with
 * `SUPERADMIN_PROTECTED`, not a 500.
 */
export const SUPERADMIN_PROTECTED_SQLSTATE = 'OT001';

const codeOf = (error: unknown): string | undefined => {
  // drizzle wraps the driver's error in `cause`; postgres.js puts the SQLSTATE on `code`.
  let current: unknown = error;
  for (let depth = 0; depth < 3 && typeof current === 'object' && current !== null; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
};

export const isSuperadminRefusal = (error: unknown): boolean =>
  codeOf(error) === SUPERADMIN_PROTECTED_SQLSTATE;

/** `toAppError`, except a superadmin trigger refusal is CONFLICT `SUPERADMIN_PROTECTED`. */
export const toStoreError = (context: string, error: unknown): AppError =>
  isSuperadminRefusal(error) ? superadminProtected('changed') : toAppError(context, error);
