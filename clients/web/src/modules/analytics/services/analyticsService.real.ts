import { apiCall, httpClient } from '@web/api';
import type {
  ByKindDto,
  DauDto,
  MessagesPerDayDto,
  ReactionsDto,
  RegistrationsPerDayDto,
  TopGroupsDto,
} from '@web/modules/analytics/types';
import type { AnalyticsService } from './analyticsService';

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
    getMessagesPerDay: (days) =>
      apiCall(() => httpClient.get<MessagesPerDayDto>('/analytics/messages-per-day', { params: { days } })),

    getDau: (days) => apiCall(() => httpClient.get<DauDto>('/analytics/dau', { params: { days } })),

    getByKind: (days) => apiCall(() => httpClient.get<ByKindDto>('/analytics/by-kind', { params: { days } })),

    getReactions: (days) =>
      apiCall(() => httpClient.get<ReactionsDto>('/analytics/reactions', { params: { days } })),

    getTopGroups: (limit) =>
      apiCall(() => httpClient.get<TopGroupsDto>('/analytics/top-groups', { params: { limit } })),

    getRegistrationsPerDay: (days) =>
      apiCall(() =>
        httpClient.get<RegistrationsPerDayDto>('/analytics/registrations-per-day', { params: { days } }),
      ),
  };
}
