import { appError, err, ErrorCode, invalid, notFound, ok, type AppError, type Result } from '@ott/kernel';
import {
  allStepsDone,
  confirmEmailMatches,
  type AccountDeletion,
} from '@identity/domain/account-deletion.js';
import { isDeleted } from '@identity/domain/profile.js';
import { checkAdminTarget } from './admin-accounts.js';
import type {
  AccountDeletionRepository,
  AdminAccountRepository,
  AdminDirectory,
  Clock,
  ProfileRepository,
} from './ports.js';

/**
 * FR-1.10 — a user deletes their own account. The caller re-types their
 * account email (`confirmEmail`); anything else is INVALID and nothing is
 * written. An admin is refused (CONFLICT): an admin leaves `identity.admins`
 * first, by hand (D-125).
 *
 * Idempotent: asking again after the saga started returns it, so a retry after
 * a lost response is harmless. Everything after the request — the services
 * erasing their data, the sign-in going last — is the saga (D-147).
 */
export const deleteMyAccount = async (
  ports: {
    profiles: ProfileRepository;
    admins: AdminDirectory;
    deletions: AccountDeletionRepository;
    clock: Clock;
  },
  input: { readonly userId: string; readonly confirmEmail: string; readonly reason: string | null },
): Promise<Result<AccountDeletion, AppError>> => {
  const profile = await ports.profiles.findById(input.userId);
  if (!profile.ok) return profile;

  if (isDeleted(profile.value)) {
    const existing = await ports.deletions.find(input.userId);
    if (!existing.ok) return existing;
    return existing.value === null ? err(notFound('profile')) : ok(existing.value);
  }

  if (!confirmEmailMatches(input.confirmEmail, profile.value.email.value)) {
    return err(invalid('the email does not match this account'));
  }

  const admin = await ports.admins.isAdmin(input.userId);
  if (!admin.ok) return admin;
  if (admin.value) return err(appError(ErrorCode.Conflict, 'an admin account cannot be deleted here'));

  return ports.deletions.request({
    targetId: input.userId,
    requestedBy: input.userId,
    reason: input.reason,
    auditedActorId: null,
    redrive: false,
    now: ports.clock.now(),
  });
};

/**
 * FR-1.11 — an admin deletes an account. Same saga, audited in
 * `identity.admin_audit`. Not yourself and not another admin (CONFLICT), an
 * unknown account is NOT_FOUND. Sent again for an unfinished saga it re-drives
 * it (D-147): every step is idempotent, so a repeat only does what is missing.
 */
export const adminDeleteAccount = async (
  ports: { adminAccounts: AdminAccountRepository; deletions: AccountDeletionRepository; clock: Clock },
  input: { readonly actorId: string; readonly targetId: string; readonly reason: string | null },
): Promise<Result<AccountDeletion, AppError>> => {
  const allowed = await checkAdminTarget(ports, input.actorId, input.targetId);
  if (!allowed.ok) return allowed;
  return ports.deletions.request({
    targetId: input.targetId,
    requestedBy: input.actorId,
    reason: input.reason,
    auditedActorId: input.actorId,
    redrive: true,
    now: ports.clock.now(),
  });
};

/**
 * FR-1.12 — one service reports its step. Recorded idempotently; when every
 * step is done the sign-in is removed and the saga completes — the last thing
 * that happens, so a failure before it leaves an account that cannot sign in
 * (it is banned) but is not yet gone, never the reverse.
 *
 * A report for an account with no saga is acknowledged and dropped.
 */
export const recordDeletionStep = async (
  ports: { deletions: AccountDeletionRepository; clock: Clock },
  input: {
    readonly userId: string;
    readonly step: Parameters<AccountDeletionRepository['recordStep']>[1];
    readonly outcome: 'done' | 'failed';
    readonly reason: string | null;
  },
): Promise<Result<'recorded' | 'completed' | 'ignored', AppError>> => {
  const recorded = await ports.deletions.recordStep(input.userId, input.step, input.outcome, input.reason);
  if (!recorded.ok) return recorded;
  if (recorded.value === null) return ok('ignored');
  if (recorded.value.status === 'completed') return ok('completed');
  if (!allStepsDone(recorded.value)) return ok('recorded');

  const completed = await ports.deletions.complete(input.userId, ports.clock.now());
  if (!completed.ok) return completed;
  return ok('completed');
};
