import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { createConsentRepository } from '@ai/adapters/outbound/store/consent-repository.js';
import { db } from './support.js';

describe('Consent Repository Integration', () => {
  const repo = createConsentRepository(db);
  const fixedNow = new Date('2026-11-05T12:00:00.000Z');

  it('returns undefined for non-existent consent', async () => {
    const userId = randomUUID();
    const result = await repo.findConsent(userId, 'smart_reply', 'openai');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toBeUndefined();
  });

  it('records consent and retrieves it', async () => {
    const userId = randomUUID();

    const recordResult = await repo.recordConsent({
      userId,
      feature: 'smart_reply',
      provider: 'openai',
      noticeVersion: '2026-11-01',
      consentedAt: fixedNow,
    });
    expect(recordResult.ok).toBe(true);

    const findResult = await repo.findConsent(userId, 'smart_reply', 'openai');
    expect(findResult.ok).toBe(true);
    if (!findResult.ok) return;
    expect(findResult.value).toBeDefined();
    expect(findResult.value?.userId).toBe(userId);
    expect(findResult.value?.feature).toBe('smart_reply');
    expect(findResult.value?.provider).toBe('openai');
    expect(findResult.value?.noticeVersion).toBe('2026-11-01');
    expect(findResult.value?.revokedAt).toBeUndefined();
  });

  it('updates noticeVersion and revokedAt on conflict', async () => {
    const userId = randomUUID();

    await repo.recordConsent({
      userId,
      feature: 'transcription',
      provider: 'openai',
      noticeVersion: '2026-10-01',
      consentedAt: fixedNow,
    });

    const revokedAt = new Date(fixedNow.getTime() + 60_000);
    const updateResult = await repo.recordConsent({
      userId,
      feature: 'transcription',
      provider: 'openai',
      noticeVersion: '2026-11-01',
      consentedAt: fixedNow,
      revokedAt,
    });
    expect(updateResult.ok).toBe(true);

    const findResult = await repo.findConsent(userId, 'transcription', 'openai');
    expect(findResult.ok).toBe(true);
    if (!findResult.ok) return;
    expect(findResult.value?.noticeVersion).toBe('2026-11-01');
    expect(findResult.value?.revokedAt).toBeDefined();
  });

  it('does not return soft-deleted consent', async () => {
    const userId = randomUUID();

    await repo.recordConsent({
      userId,
      feature: 'summarize',
      provider: 'openai',
      noticeVersion: '2026-11-01',
      consentedAt: fixedNow,
    });

    // Soft delete directly in DB
    await db.execute(sql`
      UPDATE ai.consent
      SET deleted_at = ${fixedNow.toISOString()}::timestamptz
      WHERE user_id = ${userId} AND feature = 'summarize' AND provider = 'openai'
    `);

    const findResult = await repo.findConsent(userId, 'summarize', 'openai');
    expect(findResult.ok).toBe(true);
    if (!findResult.ok) return;
    expect(findResult.value).toBeUndefined();
  });
});
