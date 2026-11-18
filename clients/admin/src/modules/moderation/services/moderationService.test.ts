import { describe, expect, it } from 'vitest';
import { createMockModerationService, seedModeration } from './moderationService';

describe('mock moderation service', () => {
  it('seed has several rows: direct and group, a long body, a missing body', () => {
    const seed = seedModeration(new Date('2026-10-03T12:00:00Z'));
    expect(seed.length).toBeGreaterThanOrEqual(5);
    expect(seed.some((e) => e.conversationName === null)).toBe(true);
    expect(seed.some((e) => e.conversationName !== null)).toBe(true);
    expect(seed.some((e) => (e.body?.length ?? 0) > 160)).toBe(true);
    expect(seed.some((e) => e.body === null)).toBe(true);
    const times = seed.map((e) => e.retractedAt);
    expect([...times].sort().reverse()).toEqual(times);
  });

  it('pages by cursor and ends with a null nextCursor', async () => {
    const service = createMockModerationService(seedModeration());
    const first = await service.list({ limit: 10 });
    if (!first.ok) throw new Error('list failed');
    expect(first.value.items).toHaveLength(10);
    expect(first.value.nextCursor).not.toBeNull();
    const second = await service.list({ limit: 100, cursor: first.value.nextCursor ?? undefined });
    if (!second.ok) throw new Error('list failed');
    expect(second.value.nextCursor).toBeNull();
    expect(first.value.items.length + second.value.items.length).toBe(seedModeration().length);
  });

  it('review keeps the verdict and the next list carries it; pending withdraws it', async () => {
    const seed = seedModeration();
    const service = createMockModerationService(seed);
    const id = seed[0]?.messageId ?? '';

    const rejected = await service.review(id, { decision: 'rejected', reason: 'wrongRetraction' });
    expect(rejected).toMatchObject({ ok: true, value: { messageId: id, review: { restored: true } } });
    const listed = await service.list({ limit: 1 });
    expect(listed.ok && listed.value.items[0]?.review).toMatchObject({
      decision: 'rejected',
      reason: 'wrongRetraction',
    });

    await service.review(id, { decision: 'pending' });
    const after = await service.list({ limit: 1 });
    expect(after.ok && after.value.items[0]?.review).toBeNull();
  });

  it('review of an unknown message is NOT_FOUND', async () => {
    const result = await createMockModerationService(seedModeration()).review('nope', {
      decision: 'approved',
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND', status: 404 } });
  });
});
