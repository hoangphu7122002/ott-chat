import type {
  AdminUserActivityPageDto,
  ByKindDto,
  DauDto,
  MembershipChurnDto,
  MessagesPerDayDto,
  ReactionsDto,
  RegistrationsPerDayDto,
  TopGroupsDto,
} from '@analytics/contract/api/statistics';
import { apiCall, httpClient } from '@admin/api/httpClient';
import { chooseService, getFeatureFlags } from '@admin/configs/env.config';
import type { ApiResult } from '@admin/api/errors';
import { fillGaps, rangeOf } from '@admin/modules/analytics/model';

/**
 * The admin's view of `/analytics/*` (D-125): the six system figures and the
 * per-user table. Typed from `@analytics/contract/api/statistics`, never
 * hand-shaped, so the mock fails to compile when the contract moves.
 * Every method takes `days`; the real service turns it into `from`/`to`.
 */
export interface AnalyticsService {
  getMessagesPerDay(days: number): Promise<ApiResult<MessagesPerDayDto>>;
  getDau(days: number): Promise<ApiResult<DauDto>>;
  getByKind(days: number): Promise<ApiResult<ByKindDto>>;
  getReactions(days: number): Promise<ApiResult<ReactionsDto>>;
  getTopGroups(limit: number, days: number): Promise<ApiResult<TopGroupsDto>>;
  getRegistrationsPerDay(days: number): Promise<ApiResult<RegistrationsPerDayDto>>;
  /** `GET /analytics/membership-churn` (D-150) — members who joined / left groups per day, already gap-filled. */
  getMembershipChurn(days: number): Promise<ApiResult<MembershipChurnDto>>;
  /** `GET /analytics/admin/by-user` — busiest first; `cursor` is opaque, `null` `nextCursor` on the last page. */
  getByUser(query: ByUserQuery): Promise<ApiResult<AdminUserActivityPageDto>>;
}

export interface ByUserQuery {
  readonly days: number;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

function createRealAnalyticsService(): AnalyticsService {
  return {
    getMessagesPerDay: (days) =>
      apiCall(() =>
        httpClient.get<MessagesPerDayDto>('/analytics/messages-per-day', { params: rangeOf(days) }),
      ),
    getDau: (days) => apiCall(() => httpClient.get<DauDto>('/analytics/dau', { params: rangeOf(days) })),
    getByKind: (days) =>
      apiCall(() => httpClient.get<ByKindDto>('/analytics/by-kind', { params: rangeOf(days) })),
    getReactions: (days) =>
      apiCall(() => httpClient.get<ReactionsDto>('/analytics/reactions', { params: rangeOf(days) })),
    getTopGroups: (limit, days) =>
      apiCall(() =>
        httpClient.get<TopGroupsDto>('/analytics/top-groups', { params: { ...rangeOf(days), limit } }),
      ),
    getRegistrationsPerDay: (days) =>
      apiCall(() =>
        httpClient.get<RegistrationsPerDayDto>('/analytics/registrations-per-day', { params: rangeOf(days) }),
      ),
    getMembershipChurn: (days) =>
      apiCall(() =>
        httpClient.get<MembershipChurnDto>('/analytics/membership-churn', { params: rangeOf(days) }),
      ),
    getByUser: ({ days, limit, cursor }) =>
      apiCall(() =>
        httpClient.get<AdminUserActivityPageDto>('/analytics/admin/by-user', {
          // `cursor` is left out entirely on the first page (exactOptionalPropertyTypes).
          params: { ...rangeOf(days), limit, ...(cursor === undefined ? {} : { cursor }) },
        }),
      ),
  };
}

/** Deterministic, so two renders of the mock look the same. */
function seededCount(key: string, seed: number): number {
  let hash = seed;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return hash % 40;
}

function seededSeries(days: number, seed: number) {
  return fillGaps([], days).map((point) => ({ day: point.day, count: seededCount(point.day, seed) }));
}

const MOCK_USER_COUNT = 120;

function mockUsers(days: number) {
  return Array.from({ length: MOCK_USER_COUNT }, (_, index) => ({
    userId: `mock-user-${String(index + 1).padStart(3, '0')}`,
    displayName: `Mock User ${index + 1}`,
    email: `user${index + 1}@example.test`,
    // Strictly decreasing, so "busiest first" holds and a cursor offset is stable.
    messagesSent: (MOCK_USER_COUNT - index) * Math.max(1, Math.round(days / 7)),
    reactionsGiven: seededCount(`r${index}`, days),
    activeDays: Math.min(days, 1 + seededCount(`d${index}`, 5)),
  }));
}

function createMockAnalyticsService(): AnalyticsService {
  const ok = <T>(value: T): Promise<ApiResult<T>> => Promise.resolve({ ok: true, value });
  return {
    getMessagesPerDay: (days) => ok({ points: seededSeries(days, 1) }),
    getDau: (days) => ok({ points: seededSeries(days, 2) }),
    getRegistrationsPerDay: (days) => ok({ points: seededSeries(days, 3) }),
    getByKind: (days) =>
      ok({
        kinds: (['text', 'image', 'video', 'document', 'audio', 'poll', 'reaction'] as const).map(
          (kind, index) => ({
            kind,
            count: seededCount(kind, days + index) + 1,
          }),
        ),
      }),
    getReactions: () =>
      ok({
        reactions: [
          { code: 'like', count: 20 },
          { code: 'heart', count: 12 },
          { code: 'haha', count: 7 },
        ],
      }),
    getTopGroups: (limit) =>
      ok({
        groups: [
          { conversationId: 'mock-group-1', name: 'Study group', messageCount: 50 },
          { conversationId: 'mock-group-2', name: 'Course project', messageCount: 30 },
          { conversationId: 'mock-group-3', name: 'Weekend plans', messageCount: 10 },
        ].slice(0, limit),
      }),
    getMembershipChurn: (days) =>
      ok({
        points: fillGaps([], days).map((point) => ({
          day: point.day,
          joined: seededCount(point.day, 11) % 9,
          left: seededCount(point.day, 12) % 4,
        })),
      }),
    getByUser: ({ days, limit, cursor }) => {
      const all = mockUsers(days);
      // The mock's cursor is the offset as a string; the real one is opaque, and the UI never reads it.
      const start = cursor === undefined ? 0 : Number(cursor);
      const items = all.slice(start, start + limit);
      const next = start + items.length;
      return ok({ items, nextCursor: next < all.length ? String(next) : null });
    },
  };
}

export const analyticsService: AnalyticsService = chooseService(getFeatureFlags().USE_MOCK_ANALYTICS, {
  mock: createMockAnalyticsService,
  real: createRealAnalyticsService,
});
