import type { AdminUserActivityDto } from '@analytics/contract/api/statistics';
import { matchesText } from '@admin/shared/table/filters';
import { compareNumbers, compareText, parseSort, sortRows } from '@admin/shared/table/sort';
import type { SortState } from '@admin/shared/table/sort';
import { userLabel } from './pages';

export const USER_SORT_KEYS = ['name', 'email', 'messages', 'reactions', 'activeDays'] as const;
export type UserSortKey = (typeof USER_SORT_KEYS)[number];

/** URL parameter names, so the page and its tests agree on them. */
export const USERS_PARAM = { q: 'q', sort: 'sort' } as const;

export interface UsersView {
  readonly q: string;
  readonly sort: SortState<UserSortKey> | null;
}

/** The view the query string describes; anything unreadable falls back to "no filter, server order". */
export function parseUsersView(params: URLSearchParams): UsersView {
  return {
    q: (params.get(USERS_PARAM.q) ?? '').trim(),
    sort: parseSort(params.get(USERS_PARAM.sort), USER_SORT_KEYS),
  };
}

export function hasUserFilters(view: UsersView): boolean {
  return view.q !== '';
}

export function filterUsers(
  rows: readonly AdminUserActivityDto[],
  view: UsersView,
): readonly AdminUserActivityDto[] {
  if (view.q === '') return rows;
  return rows.filter((user) => matchesText([userLabel(user), user.email], view.q));
}

const COMPARE: Record<UserSortKey, (a: AdminUserActivityDto, b: AdminUserActivityDto) => number> = {
  name: (a, b) => compareText(userLabel(a), userLabel(b)),
  email: (a, b) => compareText(a.email, b.email),
  messages: (a, b) => compareNumbers(a.messagesSent, b.messagesSent),
  reactions: (a, b) => compareNumbers(a.reactionsGiven, b.reactionsGiven),
  activeDays: (a, b) => compareNumbers(a.activeDays, b.activeDays),
};

/** Filter, then sort. The server's order (busiest first) is the "no sort" state. */
export function viewUsers(
  rows: readonly AdminUserActivityDto[],
  view: UsersView,
): readonly AdminUserActivityDto[] {
  return sortRows(filterUsers(rows, view), view.sort, COMPARE);
}
