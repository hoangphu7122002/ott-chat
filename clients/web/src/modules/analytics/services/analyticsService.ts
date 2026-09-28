import type { ApiResult } from '@web/api';
import type {
  ByKindDto,
  DauDto,
  MessagesPerDayDto,
  MyActivityDto,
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
 * reading a default. `days` is translated by the real service into the
 * `from`/`to` of `StatisticsRangeQuery` (the contract's one query shape for
 * every range route); `limit` is sent as `?limit=` for the ranked list.
 */
export interface AnalyticsService {
  /** `GET /analytics/messages-per-day?from=&to=` (FR-6.1). System-wide daily total, `days` long, no gaps. */
  getMessagesPerDay(days: number): Promise<ApiResult<MessagesPerDayDto>>;

  /** `GET /analytics/dau?from=&to=` (FR-6.2). Distinct active users per day, `days` long, no gaps. */
  getDau(days: number): Promise<ApiResult<DauDto>>;

  /** `GET /analytics/by-kind?from=&to=` (FR-6.3). Totals over the range, one bucket per content kind. */
  getByKind(days: number): Promise<ApiResult<ByKindDto>>;

  /** `GET /analytics/reactions?from=&to=` (FR-6.5). Totals over the range, one bucket per reaction code. */
  getReactions(days: number): Promise<ApiResult<ReactionsDto>>;

  /**
   * `GET /analytics/top-groups?from=&to=&limit=` (FR-6.4). Ranked, not
   * paginated — may be empty, and an empty answer is not a failure: T27
   * established that `daily_conversation_activity` simply holds nothing inside
   * a normal window on this stack.
   *
   * `days` is here for the same reason it is on every other method: the route
   * takes `from`/`to` like the rest of them, and a range control that silently
   * left one of the six figures pinned to the server's own 30-day default
   * would be a control that lies about half the screen.
   */
  getTopGroups(limit: number, days: number): Promise<ApiResult<TopGroupsDto>>;

  /** `GET /analytics/registrations-per-day?from=&to=` (FR-6.6). `days` long, no gaps. */
  getRegistrationsPerDay(days: number): Promise<ApiResult<RegistrationsPerDayDto>>;
  /** The signed-in user's own activity over the last `days` UTC days (D-124). */
  getMyActivity(days: number): Promise<ApiResult<MyActivityDto>>;
}
