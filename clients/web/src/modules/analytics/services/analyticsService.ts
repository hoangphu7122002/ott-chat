import type { ApiResult } from '@web/api';
import type { MyActivityDto } from '@web/modules/analytics/types';

/**
 * What the statistics page needs (R8 T4, `docs/plan/release-8-statistics.md`).
 * Built from `@analytics/contract/api/statistics` types (ADR-007 §4), never
 * hand-shaped — both implementations below satisfy this same `T`, so a
 * server-side shape change fails the mock at compile time rather than at
 * integration.
 *
 * Every method takes the request range explicitly rather than the service
 * reading a default. `days` is translated by the real service into the
 * `from`/`to` of `StatisticsRangeQuery` (the contract's one query shape for
 * every range route); `limit` is sent as `?limit=` for the ranked list.
 */
export interface AnalyticsService {
  /** The signed-in user's own activity over the last `days` UTC days (D-124). */
  getMyActivity(days: number): Promise<ApiResult<MyActivityDto>>;
}
