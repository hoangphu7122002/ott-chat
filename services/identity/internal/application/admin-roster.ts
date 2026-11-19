import { appError, err, ErrorCode, type AppError, type RateLimiter, type Result } from '@ott/kernel';
import type { AdminEntry, AdminGrant } from '@identity/domain/admin-roster.js';
import { createEmail } from '@identity/domain/email.js';
import type { AdminDirectory } from './ports.js';
import { IdentityRate, takeRate } from './rate-rules.js';

/**
 * D-154 — who administers the system. The three use cases behind
 * `GET|POST /admin/admins` and `DELETE /admin/admins/:userId`. The handler has
 * already proved the caller is an admin (`authenticateAdmin`, D-125); what
 * remains here is who may be named and the rules a revocation must pass.
 */
type Ports = { admins: AdminDirectory; limiter?: RateLimiter | undefined };

export const listAdmins = (ports: Pick<Ports, 'admins'>): Promise<Result<AdminEntry[], AppError>> =>
  ports.admins.list();

/**
 * Grants admin to the existing account with this email. INVALID for something
 * that is not an address, NOT_FOUND when no account has it (an account is never
 * created from here), and success without a write for someone already an admin.
 * Limited per caller (`identity.adminChange`): granting is the one action that
 * hands out the keys to everything else.
 */
export const grantAdmin = async (
  ports: Ports,
  input: { readonly actorId: string; readonly email: string },
): Promise<Result<AdminGrant, AppError>> => {
  const email = createEmail(input.email);
  if (!email.ok) return email;
  const limited = await takeRate(ports.limiter, IdentityRate.adminChange, input.actorId);
  if (!limited.ok) return limited;
  return ports.admins.grant(input.actorId, email.value.value);
};

/**
 * Revokes admin. Yourself is CONFLICT before anything is read; the last admin
 * and the unknown admin are decided by the store with the roster locked
 * (`AdminDirectory.revoke`), so two simultaneous revocations cannot empty it.
 */
export const revokeAdmin = async (
  ports: Ports,
  input: { readonly actorId: string; readonly targetId: string },
): Promise<Result<void, AppError>> => {
  if (input.actorId === input.targetId) {
    return err(appError(ErrorCode.Conflict, 'you cannot revoke your own admin access'));
  }
  const limited = await takeRate(ports.limiter, IdentityRate.adminChange, input.actorId);
  if (!limited.ok) return limited;
  return ports.admins.revoke(input.actorId, input.targetId);
};
