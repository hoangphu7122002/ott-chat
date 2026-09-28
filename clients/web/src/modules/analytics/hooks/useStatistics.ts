import { useQuery } from '@tanstack/react-query';
import { unwrapApiResult } from '@web/api';
import { fillGaps, previousTotals, splitWindows } from '@web/modules/analytics/model';
import { analyticsService } from '@web/modules/analytics/services';

/**
 * Server state the app goes and asks for (ADR-007 §5) — every figure here is a
 * point-in-time read, never something the server pushes, so TanStack Query is
 * the right tool for all six (unlike `chat`'s messages, which are a stream).
 */

/**
 * The windows the range control offers (T28).
 *
 * **Read the route contract before adding a fourth.** Every range route takes
 * `from` and `to`, `YYYY-MM-DD`, and nothing else (`StatisticsRangeQuery`) —
 * the client once sent `?days=`, which four routes ignored and one refused, so
 * the page showed a thirty-day default it had not asked for. A window here is
 * a number of days the **client** turns into that pair (`rangeOf` in
 * `analyticsService.real.ts`), never a parameter the server has to learn.
 */
export const STATISTICS_WINDOWS = [7, 30, 90] as const;

export type StatisticsWindow = (typeof STATISTICS_WINDOWS)[number];

/** FR-6: the window the screen opens on, and the one every figure used to be fixed at. */
export const STATISTICS_WINDOW_DAYS: StatisticsWindow = 30;

/** FR-6.4: a fixed top-N — "most active groups" has no honest meaning with a cursor. */
export const TOP_GROUPS_LIMIT = 5;

const statisticsQueryKey = (metric: string, param: number) => ['statistics', metric, param] as const;

// `select` runs `fillGaps` regardless of whether the server already did (T0
// decision 1 says it should) — the ticket's instruction is to fill here, once,
// if it turns out it doesn't. Costs nothing when the input is already
// complete: every lookup hits.
//
// It asks for `days * 2` and hands back both halves (`splitWindows`). That is
// what puts a direction under each headline figure without a second request
// per figure and without a parameter the routes do not take; the chart draws
// the newer half only.

export function useMessagesPerDayQuery(days: number) {
  return useQuery({
    queryKey: statisticsQueryKey('messages-per-day', days),
    queryFn: () => analyticsService.getMessagesPerDay(days * 2).then(unwrapApiResult),
    select: (dto) => splitWindows(fillGaps(dto.points, days * 2), days),
  });
}

export function useDauQuery(days: number) {
  return useQuery({
    queryKey: statisticsQueryKey('dau', days),
    queryFn: () => analyticsService.getDau(days * 2).then(unwrapApiResult),
    select: (dto) => splitWindows(fillGaps(dto.points, days * 2), days),
  });
}

export function useByKindQuery(days: number) {
  return useQuery({
    queryKey: statisticsQueryKey('by-kind', days),
    queryFn: () => analyticsService.getByKind(days).then(unwrapApiResult),
  });
}

export function useReactionsQuery(days: number) {
  return useQuery({
    queryKey: statisticsQueryKey('reactions', days),
    queryFn: () => analyticsService.getReactions(days).then(unwrapApiResult),
  });
}

export function useTopGroupsQuery(days: number) {
  return useQuery({
    queryKey: ['statistics', 'top-groups', TOP_GROUPS_LIMIT, days] as const,
    queryFn: () => analyticsService.getTopGroups(TOP_GROUPS_LIMIT, days).then(unwrapApiResult),
  });
}

export function useRegistrationsPerDayQuery(days: number) {
  return useQuery({
    queryKey: statisticsQueryKey('registrations-per-day', days),
    queryFn: () => analyticsService.getRegistrationsPerDay(days * 2).then(unwrapApiResult),
    select: (dto) => splitWindows(fillGaps(dto.points, days * 2), days),
  });
}

/**
 * `/statistics/me` (D-124, release #12 W1) — the **caller's own** activity.
 * `getMyActivity` reads the verified caller's rows only; there is no `userId`
 * parameter through which this could ever answer for someone else, and the
 * query key carries no user id either — sign-out clears the whole
 * `QueryClient` (`resetClientState`, D-119 T5) before the next person's app
 * ever mounts a query, the same guarantee `profile`/`contacts` already rely on.
 *
 * Two requests, not one: `MyActivityDto.totals`/`kinds` are a single window's
 * totals, not a day series, so `splitWindows`'s "double the range, split the
 * array" does not apply. The current window's own totals and kinds come from
 * `getMyActivity(days)`; the doubled request is only for `previousTotals`,
 * which the `StatTile`s need for the same "vs. the N days before" comparison
 * `messages-per-day`/`dau`/`registrations-per-day` already show.
 */
export function useMyActivityQuery(days: number) {
  return useQuery({
    queryKey: statisticsQueryKey('my-activity', days),
    queryFn: () =>
      Promise.all([
        analyticsService.getMyActivity(days).then(unwrapApiResult),
        analyticsService.getMyActivity(days * 2).then(unwrapApiResult),
      ]),
    select: ([current, doubled]) => ({
      messagesPerDay: fillGaps(current.messagesPerDay, days),
      kinds: current.kinds,
      totals: current.totals,
      previous: previousTotals(current.totals, doubled.totals),
    }),
  });
}
