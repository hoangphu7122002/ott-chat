import { describe, expect, it } from 'vitest';
import { createMockAnalyticsService } from './analyticsService.mock';

describe('createMockAnalyticsService', () => {
  describe('day-series methods (messages-per-day, dau, registrations-per-day)', () => {
    it('returns exactly `days` points for messages-per-day, oldest first, no gaps', async () => {
      const service = createMockAnalyticsService();

      const result = await service.getMessagesPerDay(7);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.points).toHaveLength(7);
      const days = result.value.points.map((p) => p.day);
      expect(days).toEqual([...days].sort());
    });

    it('dau and registrations-per-day honour the same `days` length', async () => {
      const service = createMockAnalyticsService();

      const [dau, registrations] = await Promise.all([service.getDau(5), service.getRegistrationsPerDay(5)]);

      expect(dau.ok && dau.value.points).toHaveLength(5);
      expect(registrations.ok && registrations.value.points).toHaveLength(5);
    });
  });

  describe('getByKind', () => {
    it('returns one bucket per content kind, matching ContentKindDto', async () => {
      const service = createMockAnalyticsService();

      const result = await service.getByKind(30);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const kinds = result.value.kinds.map((k) => k.kind).sort();
      expect(kinds).toEqual(['document', 'image', 'reaction', 'text', 'video']);
    });
  });

  describe('getReactions', () => {
    it('returns at least one reaction code with a positive count', async () => {
      const service = createMockAnalyticsService();

      const result = await service.getReactions(30);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.reactions.length).toBeGreaterThan(0);
      expect(result.value.reactions.every((r) => r.count > 0)).toBe(true);
    });
  });

  describe('getTopGroups', () => {
    it('respects the requested limit', async () => {
      const service = createMockAnalyticsService();

      const result = await service.getTopGroups(1, 30);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.groups.length).toBeLessThanOrEqual(1);
    });

    it('ranks by messageCount, highest first', async () => {
      const service = createMockAnalyticsService();

      const result = await service.getTopGroups(10, 30);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const counts = result.value.groups.map((g) => g.messageCount);
      expect(counts).toEqual([...counts].sort((a, b) => b - a));
    });
  });

  describe('getMyActivity', () => {
    it('answers MyActivityDto — a day series, one bucket per kind, and totals that agree with them', async () => {
      const service = createMockAnalyticsService();

      const result = await service.getMyActivity(30);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { messagesPerDay, kinds, totals } = result.value;
      expect(kinds.map((k) => k.kind).sort()).toEqual(['document', 'image', 'reaction', 'text', 'video']);
      expect(totals.messagesSent).toBe(messagesPerDay.reduce((sum, point) => sum + point.count, 0));
      expect(totals.reactionsGiven).toBe(kinds.find((k) => k.kind === 'reaction')?.count ?? 0);
      expect(totals.activeDays).toBe(messagesPerDay.length);
    });

    it('is deterministic across two calls with the same window, like every other mock figure', async () => {
      const service = createMockAnalyticsService();

      const [first, second] = await Promise.all([service.getMyActivity(14), service.getMyActivity(14)]);

      expect(first).toEqual(second);
    });
  });
});
