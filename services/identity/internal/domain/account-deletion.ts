/**
 * The account-deletion saga's rules (FR-1.10 … FR-1.12, D-147). No I/O: the
 * stores and the consumers around it only carry these decisions out.
 *
 * `DELETION_STEPS` is the contract's `ACCOUNT_DELETION_STEPS`, copied here
 * because the domain imports only the standard library (rule 1). A test pins
 * the two equal.
 */
export const DELETION_STEPS = ['chat', 'analytics', 'notification', 'media'] as const;
export type DeletionStep = (typeof DELETION_STEPS)[number];

export const DELETION_STATUSES = ['pending', 'in_progress', 'completed', 'blocked'] as const;
export type DeletionStatus = (typeof DELETION_STATUSES)[number];

export type DeletionStepState = 'pending' | 'done' | 'failed';

/** What other people see where the account used to be. */
export const DELETED_USER_NAME = 'Deleted user';

/** A reason is free text; longer than this is a mistake, not a reason. */
export const DELETION_REASON_MAX_LENGTH = 500;

export const isDeletionStep = (value: string): value is DeletionStep =>
  (DELETION_STEPS as readonly string[]).includes(value);

export const isDeletionStatus = (value: string): value is DeletionStatus =>
  (DELETION_STATUSES as readonly string[]).includes(value);

/** One row of `identity.account_deletions`, as the rules see it. */
export interface AccountDeletion {
  readonly userId: string;
  /** Who asked: the user themself, or the admin. */
  readonly requestedBy: string;
  readonly reason: string | null;
  readonly status: DeletionStatus;
  readonly stepsDone: readonly DeletionStep[];
  /** step → why it failed. A step is never in both `stepsDone` and here. */
  readonly stepsFailed: Readonly<Partial<Record<DeletionStep, string>>>;
  readonly requestedAt: Date;
  readonly completedAt: Date | null;
}

/** The address that replaces the real one on the soft-deleted profile: unique per user, never deliverable. */
export const anonymisedEmail = (userId: string): string => `deleted-${userId}@deleted.invalid`;

/**
 * FR-1.10 — the user re-types their account email before the deletion starts.
 * Case and surrounding spaces do not matter; anything else does.
 */
export const confirmEmailMatches = (typed: string, accountEmail: string): boolean =>
  typed.trim().toLowerCase() === accountEmail.trim().toLowerCase();

export const stepStates = (deletion: AccountDeletion): Record<DeletionStep, DeletionStepState> => {
  const states = {} as Record<DeletionStep, DeletionStepState>;
  for (const step of DELETION_STEPS) {
    states[step] = deletion.stepsDone.includes(step)
      ? 'done'
      : deletion.stepsFailed[step] !== undefined
        ? 'failed'
        : 'pending';
  }
  return states;
};

export const allStepsDone = (deletion: Pick<AccountDeletion, 'stepsDone'>): boolean =>
  DELETION_STEPS.every((step) => deletion.stepsDone.includes(step));

/** Everything short of `completed`, which only removing the sign-in earns. */
export const progressStatus = (
  deletion: Pick<AccountDeletion, 'stepsDone' | 'stepsFailed'>,
): Exclude<DeletionStatus, 'completed'> => {
  if (Object.keys(deletion.stepsFailed).length > 0) return 'blocked';
  return deletion.stepsDone.length === 0 ? 'pending' : 'in_progress';
};

/** Why a saga is blocked, for the admin: every failed step and its reason. `null` unless blocked. */
export const blockedReason = (deletion: AccountDeletion): string | null => {
  if (deletion.status !== 'blocked') return null;
  const parts = DELETION_STEPS.flatMap((step) => {
    const reason = deletion.stepsFailed[step];
    return reason === undefined ? [] : [`${step}: ${reason}`];
  });
  return parts.length === 0 ? null : parts.join('; ');
};

/**
 * One service's report. `done` is final and wins over any earlier `failed`
 * (a retry succeeded); `failed` never downgrades a step already `done` (a
 * stale report arriving late). A completed saga ignores everything.
 */
export const applyStepReport = (
  deletion: AccountDeletion,
  step: DeletionStep,
  outcome: 'done' | 'failed',
  reason: string | null,
): AccountDeletion => {
  if (deletion.status === 'completed') return deletion;
  const failed: Partial<Record<DeletionStep, string>> = { ...deletion.stepsFailed };
  let done = deletion.stepsDone;
  if (outcome === 'done') {
    delete failed[step];
    if (!done.includes(step)) done = [...done, step];
  } else if (!done.includes(step)) {
    failed[step] = reason === null || reason.length === 0 ? 'failed' : reason;
  }
  return {
    ...deletion,
    stepsDone: done,
    stepsFailed: failed,
    status: progressStatus({ stepsDone: done, stepsFailed: failed }),
  };
};

/** An admin sent the request again: failures are forgotten so the saga can run. Completed stays completed. */
export const redrive = (deletion: AccountDeletion): AccountDeletion =>
  deletion.status === 'completed'
    ? deletion
    : {
        ...deletion,
        stepsFailed: {},
        status: progressStatus({ stepsDone: deletion.stepsDone, stepsFailed: {} }),
      };
