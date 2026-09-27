import { useQuery } from '@tanstack/react-query';
import { unwrapApiResult } from '@web/api';
import { fillGaps } from '@web/modules/analytics/model';
import { analyticsService } from '@web/modules/analytics/services';

/**
 * Server state the app goes and asks for (ADR-007 §5) — every figure here is a
 * point-in-time read, never something the server pushes, so TanStack Query is
 * the right tool for all six (unlike `chat`'s messages, which are a stream).
 */

/** FR-6: every day-series chart asks for the same 30-day window. */
export const STATISTICS_WINDOW_DAYS = 30;

/** FR-6.4: a fixed top-N — "most active groups" has no honest meaning with a cursor. */
export const TOP_GROUPS_LIMIT = 5;

const statisticsQueryKey = (metric: string, param: number) => ['statistics', metric, param] as const;

// `select` runs `fillGaps` regardless of whether the server already did (T0
// decision 1 says it should; T1/T3 are still 501 as this is written) — the
// ticket's instruction is to fill here, once, if it turns out it doesn't.
// Costs nothing when the input is already complete: every lookup hits.

export function useMessagesPerDayQuery() {
  return useQuery({
    queryKey: statisticsQueryKey('messages-per-day', STATISTICS_WINDOW_DAYS),
    queryFn: () => analyticsService.getMessagesPerDay(STATISTICS_WINDOW_DAYS).then(unwrapApiResult),
    select: (dto) => fillGaps(dto.points, STATISTICS_WINDOW_DAYS),
  });
}

export function useDauQuery() {
  return useQuery({
    queryKey: statisticsQueryKey('dau', STATISTICS_WINDOW_DAYS),
    queryFn: () => analyticsService.getDau(STATISTICS_WINDOW_DAYS).then(unwrapApiResult),
    select: (dto) => fillGaps(dto.points, STATISTICS_WINDOW_DAYS),
  });
}

export function useByKindQuery() {
  return useQuery({
    queryKey: statisticsQueryKey('by-kind', STATISTICS_WINDOW_DAYS),
    queryFn: () => analyticsService.getByKind(STATISTICS_WINDOW_DAYS).then(unwrapApiResult),
  });
}

export function useReactionsQuery() {
  return useQuery({
    queryKey: statisticsQueryKey('reactions', STATISTICS_WINDOW_DAYS),
    queryFn: () => analyticsService.getReactions(STATISTICS_WINDOW_DAYS).then(unwrapApiResult),
  });
}

export function useTopGroupsQuery() {
  return useQuery({
    queryKey: statisticsQueryKey('top-groups', TOP_GROUPS_LIMIT),
    queryFn: () => analyticsService.getTopGroups(TOP_GROUPS_LIMIT).then(unwrapApiResult),
  });
}

export function useRegistrationsPerDayQuery() {
  return useQuery({
    queryKey: statisticsQueryKey('registrations-per-day', STATISTICS_WINDOW_DAYS),
    queryFn: () => analyticsService.getRegistrationsPerDay(STATISTICS_WINDOW_DAYS).then(unwrapApiResult),
    select: (dto) => fillGaps(dto.points, STATISTICS_WINDOW_DAYS),
  });
}
