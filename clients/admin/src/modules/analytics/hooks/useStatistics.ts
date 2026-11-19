import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { unwrapApiResult } from '@admin/api/errors';
import { fillGaps, splitWindows, TOP_GROUPS_LIMIT } from '@admin/modules/analytics/model';
import { analyticsService } from '@admin/modules/analytics/services/analyticsService';

/** Server state, read on demand — TanStack Query for all of it. */

/**
 * BUG-011: opening the dashboard is a fresh read, not a 30-second-old cache
 * (the app-wide `staleTime`). The cached copy still paints first.
 */
export const STATISTICS_QUERY_OPTIONS = { refetchOnMount: 'always' } as const;

const key = (metric: string, days: number) => ['admin', 'statistics', metric, days] as const;

// Day series ask for `days * 2` and split it, so each headline figure has the
// window before it to compare against, without a second request per figure.

export function useMessagesPerDayQuery(days: number) {
  return useQuery({
    ...STATISTICS_QUERY_OPTIONS,
    placeholderData: keepPreviousData,
    queryKey: key('messages-per-day', days),
    queryFn: () => analyticsService.getMessagesPerDay(days * 2).then(unwrapApiResult),
    select: (dto) => splitWindows(fillGaps(dto.points, days * 2), days),
  });
}

export function useDauQuery(days: number) {
  return useQuery({
    ...STATISTICS_QUERY_OPTIONS,
    placeholderData: keepPreviousData,
    queryKey: key('dau', days),
    queryFn: () => analyticsService.getDau(days * 2).then(unwrapApiResult),
    select: (dto) => splitWindows(fillGaps(dto.points, days * 2), days),
  });
}

export function useRegistrationsPerDayQuery(days: number) {
  return useQuery({
    ...STATISTICS_QUERY_OPTIONS,
    placeholderData: keepPreviousData,
    queryKey: key('registrations-per-day', days),
    queryFn: () => analyticsService.getRegistrationsPerDay(days * 2).then(unwrapApiResult),
    select: (dto) => splitWindows(fillGaps(dto.points, days * 2), days),
  });
}

export function useByKindQuery(days: number) {
  return useQuery({
    ...STATISTICS_QUERY_OPTIONS,
    placeholderData: keepPreviousData,
    queryKey: key('by-kind', days),
    queryFn: () => analyticsService.getByKind(days).then(unwrapApiResult),
  });
}

export function useReactionsQuery(days: number) {
  return useQuery({
    ...STATISTICS_QUERY_OPTIONS,
    placeholderData: keepPreviousData,
    queryKey: key('reactions', days),
    queryFn: () => analyticsService.getReactions(days).then(unwrapApiResult),
  });
}

export function useTopGroupsQuery(days: number) {
  return useQuery({
    ...STATISTICS_QUERY_OPTIONS,
    placeholderData: keepPreviousData,
    queryKey: ['admin', 'statistics', 'top-groups', TOP_GROUPS_LIMIT, days] as const,
    queryFn: () => analyticsService.getTopGroups(TOP_GROUPS_LIMIT, days).then(unwrapApiResult),
  });
}

/**
 * D-150 — group membership churn. The server fills the days, so this only
 * splits the one answer into the two series the dashboard draws.
 */
export function useMembershipChurnQuery(days: number) {
  return useQuery({
    ...STATISTICS_QUERY_OPTIONS,
    placeholderData: keepPreviousData,
    queryKey: key('membership-churn', days),
    queryFn: () => analyticsService.getMembershipChurn(days).then(unwrapApiResult),
  });
}

export const USERS_PAGE_SIZE = 50;

/** The by-user table, one page per request, following `nextCursor` until it is `null`. */
export function useUsersQuery(days: number) {
  return useInfiniteQuery({
    ...STATISTICS_QUERY_OPTIONS,
    queryKey: ['admin', 'by-user', days] as const,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      analyticsService.getByUser({ days, limit: USERS_PAGE_SIZE, cursor: pageParam }).then(unwrapApiResult),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
