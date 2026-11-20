import { describe, expect, it } from 'vitest';
import { createMockAnalyticsService } from './analyticsService.mock';

describe('createMockAnalyticsService', () => {
  describe('getMyActivity', () => {
    it('answers MyActivityDto — a day series, one bucket per kind, and totals that agree with them', async () => {
      const service = createMockAnalyticsService();

      const result = await service.getMyActivity(30);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { messagesPerDay, kinds, totals } = result.value;
      expect(kinds.map((k) => k.kind).sort()).toEqual([
        'audio',
        'document',
        'image',
        'poll',
        'reaction',
        'text',
        'video',
      ]);
      expect(totals.messagesSent).toBe(messagesPerDay.reduce((sum, point) => sum + point.count, 0));
      expect(totals.reactionsGiven).toBe(kinds.find((k) => k.kind === 'reaction')?.count ?? 0);
      expect(totals.activeDays).toBe(messagesPerDay.length);
    });

    it('D-150 — carries the round 2 fields: 24 hour buckets, engagement, received, top conversations', async () => {
      const result = await createMockAnalyticsService().getMyActivity(30);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const {
        hourOfDayUtc,
        engagement,
        receivedPerDay,
        messagesReceived,
        topConversations,
        mediaBytesPerDay,
      } = result.value;
      expect(hourOfDayUtc).toHaveLength(24);
      expect(engagement?.mediaBytesSent).toBe(mediaBytesPerDay?.reduce((sum, point) => sum + point.count, 0));
      expect(messagesReceived).toBe(receivedPerDay?.reduce((sum, point) => sum + point.count, 0));
      expect(topConversations?.length).toBeGreaterThan(0);
    });

    it('is deterministic across two calls with the same window, like every other mock figure', async () => {
      const service = createMockAnalyticsService();

      const [first, second] = await Promise.all([service.getMyActivity(14), service.getMyActivity(14)]);

      expect(first).toEqual(second);
    });
  });
});
