/**
 * Account deletion (FR-1.10, FR-1.11, FR-1.12, D-147).
 *
 * Deleting an account is a **saga**, not a transaction: identity marks the
 * account deleted at once and emits `AccountDeleted`; each service named in
 * `ACCOUNT_DELETION_STEPS` then erases its own data and reports back, and
 * identity removes the sign-in (`auth.users`) last, when every step is done.
 */

/**
 * The services that must erase their own data, in no particular order — they
 * run in parallel. Identity's own work happens in the request itself, so it is
 * not a step. A name here is a promise that one consumer reports it
 * (`AccountDeletionStepReportedEvent`).
 */
export const ACCOUNT_DELETION_STEPS = ['chat', 'analytics', 'notification', 'media'] as const;
export type AccountDeletionStep = (typeof ACCOUNT_DELETION_STEPS)[number];

/**
 * Overall: `pending` nothing reported yet · `in_progress` some steps done ·
 * `completed` every step done and the sign-in removed · `blocked` a step
 * failed and needs a person (an admin re-sends the request to retry).
 */
export type AccountDeletionStatus = 'pending' | 'in_progress' | 'completed' | 'blocked';

/** One service's step, as the admin sees it. */
export type AccountDeletionStepState = 'pending' | 'done' | 'failed';

export interface AccountDeletionDto {
  readonly status: AccountDeletionStatus;
  readonly steps: Readonly<Record<AccountDeletionStep, AccountDeletionStepState>>;
  /** Why the saga is blocked: which step failed and why. `null` unless `status` is `blocked`. */
  readonly blockedReason: string | null;
  readonly requestedAt: string;
  readonly completedAt: string | null;
  /** `self` when the user asked, `admin` when an administrator did. */
  readonly requestedBy: 'self' | 'admin';
}

/**
 * `POST /api/v1/me/deletion` → 202 `AccountDeletionDto`. The caller must
 * re-type their account email (`confirmEmail`, case-insensitive) — a wrong one
 * is 400. An admin account is refused (409): removing an admin is a psql
 * change to `identity.admins` (D-125). Idempotent: asking again returns the
 * saga already running. The caller's sign-in stops working at once; the
 * access token already issued lasts at most an hour (D-126).
 */
export interface DeleteMyAccountRequest {
  readonly confirmEmail: string;
  readonly reason?: string;
}

/**
 * `POST /api/v1/admin/users/:userId/deletion` → 202 `AccountDeletionDto`.
 * Admin only; audited in `identity.admin_audit`. Not yourself, not another
 * admin (409), an unknown user is 404. Sent again for a `blocked` account it
 * re-drives the saga: every step is idempotent, so a repeat changes nothing
 * that already happened.
 */
export interface AdminDeleteAccountRequest {
  readonly reason?: string;
}
