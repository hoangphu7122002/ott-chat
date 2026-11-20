import { fillGaps } from '@web/modules/analytics/model';
import type { ContentKindDto, MyActivityDto } from '@web/modules/analytics/types';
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

const CONTENT_KINDS: readonly ContentKindDto[] = [
  'text',
  'image',
  'video',
  'document',
  'audio',
  'poll',
  'reaction',
];

/**
 * In-memory `AnalyticsService` (ADR-007 §4, D-108). Seeded and deterministic
 * so the charts have something to show against `USE_MOCK_ANALYTICS`
 * before T1–T3 (#58–60) land — this ticket's whole reason for building
 * against the mock instead of queueing behind them.
 *
 * A mock never appears in a test that claims to exercise the system — those
 * run against `make dev`.
 */
export function createMockAnalyticsService(): AnalyticsService {
  return {
    getMyActivity: (days) => {
      const points = seededDailySeries(days, 4).filter((point) => point.count > 0);
      const kinds = CONTENT_KINDS.map((kind, index) => ({
        kind,
        count: seededCount(kind, days + index + 7),
      }));
      const messagesSent = points.reduce((sum, point) => sum + point.count, 0);
      const received = seededDailySeries(days, 9).filter((point) => point.count > 0);
      const mediaDays = points.filter((point) => point.count % 3 === 0);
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
          engagement: {
            repliesSent: Math.round(messagesSent * 0.2),
            forwardsSent: Math.round(messagesSent * 0.05),
            mentionsMade: Math.round(messagesSent * 0.08),
            mediaBytesSent: mediaDays.reduce((sum, point) => sum + point.count * 350_000, 0),
          },
          mediaBytesPerDay: mediaDays.map((point) => ({ day: point.day, count: point.count * 350_000 })),
          // A day-shaped curve, peaking in the evening UTC (an evening for UTC+7 is the early morning).
          hourOfDayUtc: Array.from({ length: 24 }, (_, hour) =>
            Math.round(messagesSent * Math.max(0, Math.cos(((hour - 14) / 24) * Math.PI * 2) + 0.2) * 0.04),
          ),
          messagesReceived: received.reduce((sum, point) => sum + point.count, 0),
          receivedPerDay: received,
          topConversations: [
            {
              conversationId: 'mock-group-1',
              kind: 'group',
              name: 'Team Alpha',
              messageCount: Math.round(messagesSent * 0.5),
            },
            {
              conversationId: 'mock-direct-1',
              kind: 'direct',
              name: 'Linh',
              messageCount: Math.round(messagesSent * 0.3),
            },
            {
              conversationId: 'mock-direct-2',
              kind: 'direct',
              name: null,
              messageCount: Math.round(messagesSent * 0.1),
            },
          ],
        } satisfies MyActivityDto,
      });
    },
  };
}
