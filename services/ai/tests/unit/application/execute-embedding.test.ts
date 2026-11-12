import { describe, expect, it } from 'vitest';
import { err, ok, unavailable } from '@ott/kernel';
import { executeEmbedding } from '@ai/application/execute-embedding.js';
import { CURRENT_PRIVACY_NOTICE_VERSION } from '@ai/domain/consent.js';
import {
  FakeConsentStore,
  FakeEmbeddingProvider,
  FakeFeatureFlagReader,
  FakeUsageStore,
} from '@ai/tests/unit/fakes.js';

describe('executeEmbedding Use Case', () => {
  const clock = { now: () => new Date('2026-11-05T00:00:00Z') };

  it('generates embeddings, calculates actual cost, and settles usage with ledgerId', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    await consent.recordConsent({
      userId: 'usr-1',
      feature: 'embedding',
      provider: 'openai',
      noticeVersion: CURRENT_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-05T00:00:00Z'),
    });
    const usage = new FakeUsageStore();
    const embeddingProvider = new FakeEmbeddingProvider();
    embeddingProvider.setResult(
      ok({
        embeddings: [[0.05, 0.1, 0.15]],
        totalTokens: 500_000,
        model: 'text-embedding-3-small',
      }),
    );

    const res = await executeEmbedding(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        embeddingProvider,
        clock,
        newId: () => 'res-emb-1',
      },
      {
        input: 'search query',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-emb-1',
      },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.embeddings).toEqual([[0.05, 0.1, 0.15]]);
      expect(res.value.totalTokens).toBe(500_000);
      expect(res.value.model).toBe('text-embedding-3-small');
    }

    expect(usage.settlements).toHaveLength(1);
    expect(usage.settlements[0]?.id).toBe('res-emb-1');
    // text-embedding-3-small: 500_000 * 20_000 / 1_000_000 = 10,000 micro-USD
    expect(usage.settlements[0]?.actualCostMicroUsd).toBe(10_000);
  });

  it('cancels usage with correct ledger id when provider fails', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    await consent.recordConsent({
      userId: 'usr-1',
      feature: 'embedding',
      provider: 'openai',
      noticeVersion: CURRENT_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-05T00:00:00Z'),
    });
    const usage = new FakeUsageStore();
    usage.setReserveResult(
      ok({
        id: 'matched-emb-ledger-id',
        status: 'reserved',
        reservedCostMicroUsd: 10,
      }),
    );
    const embeddingProvider = new FakeEmbeddingProvider();
    embeddingProvider.setResult(err(unavailable('Embedding API down')));

    const res = await executeEmbedding(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        embeddingProvider,
        clock,
        newId: () => 'unmatched-res-id',
      },
      {
        input: ['text1', 'text2'],
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-emb-fail',
      },
    );

    expect(res.ok).toBe(false);
    expect(usage.cancellations).toHaveLength(1);
    expect(usage.cancellations[0]?.id).toBe('matched-emb-ledger-id');
  });

  it('rejects without calling provider when user has not consented', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    const usage = new FakeUsageStore();
    const embeddingProvider = new FakeEmbeddingProvider();

    const res = await executeEmbedding(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        embeddingProvider,
        clock,
        newId: () => 'res-no-consent',
      },
      {
        input: 'query',
        callerUserId: 'usr-no-consent',
        idempotencyKey: 'idem-no-consent',
      },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('FORBIDDEN');
    }
    expect(embeddingProvider.calls).toHaveLength(0);
  });
});
