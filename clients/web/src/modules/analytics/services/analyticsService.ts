import type { ApiResult } from '@web/api';
import type {
  ByKindDto,
  DauDto,
  MessagesPerDayDto,
  ReactionsDto,
  RegistrationsPerDayDto,
  TopGroupsDto,
} from '@web/modules/analytics/types';

/**
 * What the statistics page needs (R8 T4, `docs/plan/release-8-statistics.md`).
 * Built from `@analytics/contract/api/statistics` types (ADR-007 §4), never
 * hand-shaped — both implementations below satisfy this same `T`, so a
 * server-side shape change fails the mock at compile time rather than at
 * integration.
 *
 * Every method takes the request range explicitly rather than the service
 * reading a default: T1–T3 (#58–60) had not defined a query-string shape
 * when this was written (every route still answered 501), so `days`/`limit`
 * here are this ticket's proposal for what the real routes accept — `?days=`
 * for a day-series or a totals-over-range, `?limit=` for the ranked list.
 */
export interface AnalyticsService {
  /** `GET /analytics/messages-per-day?days=` (FR-6.1). System-wide daily total, `days` long, no gaps. */
  getMessagesPerDay(days: number): Promise<ApiResult<MessagesPerDayDto>>;

  /** `GET /analytics/dau?days=` (FR-6.2). Distinct active users per day, `days` long, no gaps. */
  getDau(days: number): Promise<ApiResult<DauDto>>;

  /** `GET /analytics/by-kind?days=` (FR-6.3). Totals over the range, one bucket per content kind. */
  getByKind(days: number): Promise<ApiResult<ByKindDto>>;

  /** `GET /analytics/reactions?days=` (FR-6.5). Totals over the range, one bucket per reaction code. */
  getReactions(days: number): Promise<ApiResult<ReactionsDto>>;

  /** `GET /analytics/top-groups?limit=` (FR-6.4). Ranked, not paginated — may be empty (T2 cannot backfill). */
  getTopGroups(limit: number): Promise<ApiResult<TopGroupsDto>>;

  /** `GET /analytics/registrations-per-day?days=` (FR-6.6). `days` long, no gaps. */
  getRegistrationsPerDay(days: number): Promise<ApiResult<RegistrationsPerDayDto>>;
}
