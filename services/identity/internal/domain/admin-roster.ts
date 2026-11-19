import { appError, err, ErrorCode, notFound, ok, type AppError, type Result } from '@ott/kernel';

/**
 * One live administrator as the admin app lists them (D-154): a live
 * `identity.admins` row, the person's display name, and who granted it when the
 * audit trail recorded that. Read model; never built from a request.
 */
export interface AdminEntry {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  /** When this grant began. A revoked admin who is granted again starts a new "since". */
  readonly since: Date;
  /**
   * The email of the admin who granted it, from the latest `grant` row of
   * `identity.admin_audit`; `null` for an admin added by hand (psql, the seed — D-125).
   */
  readonly grantedByEmail: string | null;
}

/**
 * Whether `actorId` may revoke `targetId`, given who is an admin right now (D-154).
 * Pure, so the store can run it **inside the transaction that holds the roster
 * locked** — two admins revoking each other at the same instant must not leave
 * nobody — and the in-memory fake can run the very same rule.
 *
 * - yourself: CONFLICT. Someone else revokes you, so there is always a person who chose it.
 * - not a live admin: NOT_FOUND.
 * - the only live admin: CONFLICT. The app has no other way to name an admin (D-125),
 *   so a roster of nobody cannot be repaired without psql.
 */
export const checkRevocation = (input: {
  readonly actorId: string;
  readonly targetId: string;
  readonly liveAdminIds: readonly string[];
}): Result<void, AppError> => {
  if (input.actorId === input.targetId) {
    return err(appError(ErrorCode.Conflict, 'you cannot revoke your own admin access'));
  }
  if (!input.liveAdminIds.includes(input.targetId)) return err(notFound('administrator'));
  if (input.liveAdminIds.length <= 1) {
    return err(appError(ErrorCode.Conflict, 'the last administrator cannot be revoked'));
  }
  return ok(undefined);
};

/** What `grant` did: a new grant (or a revival of a revoked one), or nothing because they already were admin. */
export interface AdminGrant {
  readonly admin: AdminEntry;
  readonly alreadyAdmin: boolean;
}
