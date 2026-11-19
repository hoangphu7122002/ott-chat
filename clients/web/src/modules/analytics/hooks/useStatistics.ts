import { useQuery } from '@tanstack/react-query';
import { unwrapApiResult } from '@web/api';
import { fillGaps, previousTotals } from '@web/modules/analytics/model';
import { analyticsService } from '@web/modules/analytics/services';

/**
 * Server state the app goes and asks for (ADR-007 §5) — every figure here is a
 * point-in-time read, never something the server pushes, so TanStack Query is
 * the right tool (unlike `chat`'s messages, which are a stream).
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

const ZERO_ENGAGEMENT = { repliesSent: 0, forwardsSent: 0, mentionsMade: 0, mediaBytesSent: 0 } as const;
const ZERO_HOURS: readonly number[] = Array.from({ length: 24 }, () => 0);

/**
 * BUG-011: opening the Statistics tab is a fresh read. The app-wide `staleTime`
 * (30 s, `tanstack-query.config.ts`) made a visit inside that window serve the
 * cache and send nothing, so figures from a minute ago looked current. `'always'`
 * refetches on every mount, stale or not; the cached copy still paints first.
 */
export const STATISTICS_QUERY_OPTIONS = { refetchOnMount: 'always' } as const;

const statisticsQueryKey = (metric: string, param: number) => ['statistics', metric, param] as const;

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
    ...STATISTICS_QUERY_OPTIONS,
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
      // D-150 — every field is optional on the wire (an older server omits them),
      // so each falls back to "nothing" instead of leaving the page to guess.
      engagement: current.engagement ?? ZERO_ENGAGEMENT,
      mediaBytesPerDay: current.mediaBytesPerDay ?? [],
      hourOfDayUtc: current.hourOfDayUtc ?? ZERO_HOURS,
      messagesReceived: current.messagesReceived ?? 0,
      receivedPerDay: fillGaps(current.receivedPerDay ?? [], days),
      topConversations: current.topConversations ?? [],
    }),
  });
}
