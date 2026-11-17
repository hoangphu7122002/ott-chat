import type { AdminUserDto } from '@identity/contract/api/admin';
import { oneOf } from '@admin/shared/table/filters';
import { compareNumbers, compareText, parseSort, sortRows } from '@admin/shared/table/sort';
import type { SortState } from '@admin/shared/table/sort';
import { accountLabel, deriveStatus } from './accounts';

export const ACCOUNT_SORT_KEYS = ['name', 'email', 'created', 'status'] as const;
export type AccountSortKey = (typeof ACCOUNT_SORT_KEYS)[number];

export const ACCOUNT_STATUS_FILTERS = ['active', 'locked', 'deleted', 'admin'] as const;
export type AccountStatusFilter = (typeof ACCOUNT_STATUS_FILTERS)[number];

/** URL parameter names. `q` is sent to the server; `status` and `sort` act on the rows loaded. */
export const ACCOUNTS_PARAM = { q: 'q', status: 'status', sort: 'sort' } as const;

export interface AccountsView {
  /** The server-side search text (trimmed, `''` when none). */
  readonly q: string;
  readonly status: AccountStatusFilter | undefined;
  readonly sort: SortState<AccountSortKey> | null;
}

export function parseAccountsView(params: URLSearchParams): AccountsView {
  return {
    q: (params.get(ACCOUNTS_PARAM.q) ?? '').trim(),
    status: oneOf(params.get(ACCOUNTS_PARAM.status), ACCOUNT_STATUS_FILTERS),
    sort: parseSort(params.get(ACCOUNTS_PARAM.sort), ACCOUNT_SORT_KEYS),
  };
}

export function hasAccountFilters(view: AccountsView): boolean {
  return view.q !== '' || view.status !== undefined;
}

/** Locked, deleted and admin are not exclusive (an admin can be locked), so each is its own test. */
export function matchesStatus(
  user: Pick<AdminUserDto, 'lockedUntil' | 'deleted' | 'isAdmin'>,
  filter: AccountStatusFilter,
  now: Date,
): boolean {
  const { state, isAdmin } = deriveStatus(user, now);
  switch (filter) {
    case 'active':
      return state.kind === 'active';
    case 'locked':
      return state.kind === 'locked';
    case 'deleted':
      return state.kind === 'deleted';
    case 'admin':
      return isAdmin;
  }
}

/** Sort order of the status column: live accounts first, then locked, then deleted. */
const STATE_RANK = { active: 0, locked: 1, deleted: 2 } as const;

function compareCreated(a: AdminUserDto, b: AdminUserDto): number {
  return compareNumbers(Date.parse(a.createdAt) || 0, Date.parse(b.createdAt) || 0);
}

/** Status filter, then sort. `now` is a parameter so this stays pure. */
export function viewAccounts(
  rows: readonly AdminUserDto[],
  view: AccountsView,
  now: Date,
): readonly AdminUserDto[] {
  const { status } = view;
  const kept = status === undefined ? rows : rows.filter((user) => matchesStatus(user, status, now));
  return sortRows(kept, view.sort, {
    name: (a, b) => compareText(accountLabel(a), accountLabel(b)),
    email: (a, b) => compareText(a.email, b.email),
    created: compareCreated,
    status: (a, b) =>
      compareNumbers(
        STATE_RANK[deriveStatus(a, now).state.kind],
        STATE_RANK[deriveStatus(b, now).state.kind],
      ),
  });
}
