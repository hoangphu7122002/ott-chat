import { fillGaps } from '@web/modules/analytics/model';
import type {
  ByKindDto,
  ContentKindDto,
  DauDto,
  MessagesPerDayDto,
  MyActivityDto,
  ReactionsDto,
  RegistrationsPerDayDto,
  TopGroupDto,
  TopGroupsDto,
} from '@web/modules/analytics/types';
import type { AnalyticsService } from './analyticsService';

/** Deterministic, not random — a snapshot of the mock across two renders should look the same. */
function seededCount(day: string, seed: number): number {
  let hash = seed;
  for (let i = 0; i < day.length; i += 1) hash = (hash * 31 + day.charCodeAt(i)) >>> 0;
  return hash % 40;
}

function seededDailySeries(days: number, seed: number) {
  const points = fillGaps([], days).map((point) => ({ day: point.day, count: seededCount(point.day, seed) }));
  // fillGaps ran over an empty input purely to mint the `days`-long UTC range;
  // every point above gets its own seeded count, so this is never actually a gap.
  return points;
}

const CONTENT_KINDS: readonly ContentKindDto[] = ['text', 'image', 'video', 'document', 'reaction'];

const SEED_GROUPS: ReadonlyArray<Omit<TopGroupDto, 'messageCount'> & { readonly weight: number }> = [
  { conversationId: 'seed-group-1', name: 'Study group', weight: 5 },
  { conversationId: 'seed-direct-1', name: 'Alice', weight: 3 },
  { conversationId: 'seed-group-2', name: 'Course project', weight: 1 },
];

/**
 * In-memory `AnalyticsService` (ADR-007 §4, D-108). Seeded and deterministic
 * so the six charts have something to show against `USE_MOCK_ANALYTICS`
 * before T1–T3 (#58–60) land — this ticket's whole reason for building
 * against the mock instead of queueing behind them.
 *
 * A mock never appears in a test that claims to exercise the system — those
 * run against `make dev`.
 */
export function createMockAnalyticsService(): AnalyticsService {
  return {
    getMessagesPerDay: (days) =>
      Promise.resolve({
        ok: true,
        value: { points: seededDailySeries(days, 1) } satisfies MessagesPerDayDto,
      }),

    getDau: (days) =>
      Promise.resolve({ ok: true, value: { points: seededDailySeries(days, 2) } satisfies DauDto }),

    getRegistrationsPerDay: (days) =>
      Promise.resolve({
        ok: true,
        value: { points: seededDailySeries(days, 3) } satisfies RegistrationsPerDayDto,
      }),

    getByKind: (days) =>
      Promise.resolve({
        ok: true,
        value: {
          kinds: CONTENT_KINDS.map((kind, index) => ({ kind, count: seededCount(kind, days + index) + 1 })),
        } satisfies ByKindDto,
      }),

    getReactions: () =>
      Promise.resolve({
        ok: true,
        value: {
          reactions: [
            { code: 'heart', count: 12 },
            { code: 'haha', count: 7 },
            { code: 'like', count: 20 },
          ],
        } satisfies ReactionsDto,
      }),

    // `days` is ignored on purpose: these three weights are fixed fixture
    // data, so every window would answer the same thing anyway.
    getTopGroups: (limit) =>
      Promise.resolve({
        ok: true,
        value: {
          groups: SEED_GROUPS.map((group) => ({
            conversationId: group.conversationId,
            name: group.name,
            messageCount: group.weight * 10,
          }))
            .sort((a, b) => b.messageCount - a.messageCount)
            .slice(0, limit),
        } satisfies TopGroupsDto,
      }),

    getMyActivity: (days) => {
      const points = seededDailySeries(days, 4).filter((point) => point.count > 0);
      const kinds = CONTENT_KINDS.map((kind, index) => ({
        kind,
        count: seededCount(kind, days + index + 7),
      }));
      const messagesSent = points.reduce((sum, point) => sum + point.count, 0);
      return Promise.resolve({
        ok: true,
        value: {
          messagesPerDay: points,
          kinds,
          totals: {
            messagesSent,
            reactionsGiven: kinds.find((kind) => kind.kind === 'reaction')?.count ?? 0,
            activeDays: points.length,
          },
        } satisfies MyActivityDto,
      });
    },
  };
}
