import { ACCOUNT_DELETION_STEPS } from '@identity/contract/api/account-deletion';
import type {
  AccountDeletionDto,
  AccountDeletionStatus,
  AccountDeletionStep,
  AccountDeletionStepState,
} from '@identity/contract/api/account-deletion';
import type { AdminUserDto, AdminUserPageDto } from '@identity/contract/api/admin';
import type { ApiError } from '@admin/api/errors';

/** What the status column shows. `deleted` wins over `locked`; `admin` is a badge beside either. */
export type AccountState =
  | { readonly kind: 'active' }
  | { readonly kind: 'locked'; readonly until: string }
  | { readonly kind: 'deleted' };

export interface AccountStatus {
  readonly state: AccountState;
  readonly isAdmin: boolean;
}

/**
 * A lock whose end is in the past is over: the server nulls it, but a page that
 * has sat open past the deadline must not still say "Locked". `now` is a
 * parameter so this stays pure.
 */
export function deriveStatus(
  user: Pick<AdminUserDto, 'lockedUntil' | 'deleted' | 'isAdmin'>,
  now: Date,
): AccountStatus {
  if (user.deleted) return { state: { kind: 'deleted' }, isAdmin: user.isAdmin };
  if (user.lockedUntil !== null) {
    const end = new Date(user.lockedUntil).getTime();
    if (!Number.isNaN(end) && end > now.getTime()) {
      return { state: { kind: 'locked', until: user.lockedUntil }, isAdmin: user.isAdmin };
    }
  }
  return { state: { kind: 'active' }, isAdmin: user.isAdmin };
}

export type AccountAction = 'lock' | 'unlock';

/**
 * Which action a row offers, or `null` for none. Never for an admin or for the
 * signed-in admin themself (the server answers 409; the UI does not offer it),
 * and never for a deleted account, which cannot sign in anyway.
 */
export function actionFor(
  user: Pick<AdminUserDto, 'userId' | 'lockedUntil' | 'deleted' | 'isAdmin'>,
  myUserId: string,
  now: Date,
): AccountAction | null {
  if (user.isAdmin || user.userId === myUserId) return null;
  const { state } = deriveStatus(user, now);
  if (state.kind === 'deleted') return null;
  return state.kind === 'locked' ? 'unlock' : 'lock';
}

/**
 * "Delete account" (FR-1.11): not for an admin, for yourself, or for an account
 * that is already deleted or has a deletion under way — those show status, not a button.
 */
export function canDeleteAccount(
  user: Pick<AdminUserDto, 'userId' | 'deleted' | 'isAdmin' | 'deletion'>,
  myUserId: string,
): boolean {
  if (user.isAdmin || user.userId === myUserId) return false;
  return !user.deleted && user.deletion === null;
}

/** "Retry deletion": the same request again, offered only while the saga is `blocked`. */
export function canRetryDeletion(
  user: Pick<AdminUserDto, 'userId' | 'isAdmin' | 'deletion'>,
  myUserId: string,
): boolean {
  if (user.isAdmin || user.userId === myUserId) return false;
  return user.deletion?.status === 'blocked';
}

/** The deletion badge's status, or `null` when no deletion was ever requested. */
export function deletionBadge(deletion: AccountDeletionDto | null): AccountDeletionStatus | null {
  return deletion === null ? null : deletion.status;
}

export interface DeletionStepRow {
  readonly step: AccountDeletionStep;
  readonly state: AccountDeletionStepState;
}

/** One row per service, in the contract's order, so the list never reshuffles between refetches. */
export function deletionStepRows(deletion: AccountDeletionDto): readonly DeletionStepRow[] {
  return ACCOUNT_DELETION_STEPS.map((step) => ({ step, state: deletion.steps[step] }));
}

/** First occurrence wins: a refetch of an earlier page must not duplicate a row (or a React key). */
export function flattenAccountPages(pages: readonly AdminUserPageDto[]): readonly AdminUserDto[] {
  const seen = new Set<string>();
  const rows: AdminUserDto[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.userId)) continue;
      seen.add(item.userId);
      rows.push(item);
    }
  }
  return rows;
}

/** A person with no display name is shown by email. */
export function accountLabel(user: Pick<AdminUserDto, 'displayName' | 'email'>): string {
  const name = user.displayName.trim();
  return name.length > 0 ? name : user.email;
}

/** The search box's text as the `q` parameter: trimmed, and absent when empty. */
export function searchParam(text: string): string | undefined {
  const q = text.trim();
  return q.length > 0 ? q : undefined;
}

/** A blank reason is no reason: the request omits the field. */
export function reasonParam(text: string): string | undefined {
  const reason = text.trim();
  return reason.length > 0 ? reason : undefined;
}

export type ActionErrorKind = 'conflict' | 'notFound' | 'generic';

/** 409 → you targeted yourself or an admin; 404 → the account is gone; anything else is generic. */
export function classifyActionError(error: ApiError): ActionErrorKind {
  if (error.status === 409) return 'conflict';
  if (error.status === 404) return 'notFound';
  return 'generic';
}
