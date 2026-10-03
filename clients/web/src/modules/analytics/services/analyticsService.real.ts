import { apiCall, httpClient } from '@web/api';
import type { MyActivityDto, StatisticsRangeQuery } from '@web/modules/analytics/types';
import { utcDayRange } from '@web/modules/analytics/model';
import type { AnalyticsService } from './analyticsService';

/**
 * The `days` UTC days ending today, as the `from`/`to` every range route
 * reads (`StatisticsRangeQuery`). The routes never read `?days=`: four of
 * them ignored it and answered their 30-day default by coincidence, and
 * `registrations-per-day` refused it (FR-6.6).
 */
function rangeOf(days: number): StatisticsRangeQuery {
  const range = utcDayRange(days);
  return { from: range[0], to: range[range.length - 1] };
}

/**
 * The real `AnalyticsService` (ADR-007 §4, D-108) — `httpClient` already
 * attaches the token and maps the error envelope (D-97), so this is
 * translate-the-call and nothing else. `USE_MOCK_ANALYTICS=false` switches
 * this in.
 *
 * Paths are relative to `httpClient`'s `/api/v1` base; analytics's own
 * `basePath` (`services/analytics/internal/adapters/inbound/http/routes.ts`)
 * is `/api/v1/analytics`, so every call here is prefixed `/analytics`.
 *
 * Every call names its response type explicitly — axios's own generic
 * defaults to `any`, which would unify with whatever `AnalyticsService`
 * declares with zero structural check, silently defeating the compile-time
 * guard ADR-007 §4 claims for this seam.
 */
export function createRealAnalyticsService(): AnalyticsService {
  return {
    getMyActivity: (days) =>
      apiCall(() => httpClient.get<MyActivityDto>('/analytics/me', { params: rangeOf(days) })),
  };
}
