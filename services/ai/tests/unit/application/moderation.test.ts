import { describe, expect, it } from 'vitest';
import { err, ok, unavailable } from '@ott/kernel';
import { executeModeration } from '@ai/application/execute-moderation.js';
import {
  FakeConsentStore,
  FakeFeatureFlagReader,
  FakeModerationProvider,
  FakeResultCacheStore,
  FakeUsageStore,
} from '@ai/tests/unit/fakes.js';

describe('executeModeration Use Case', () => {
  const clock = { now: () => new Date('2026-11-05T00:00:00Z') };

  it('runs moderation, settles usage with ledgerId at 0 cost, caches result', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    const usage = new FakeUsageStore();
    const cache = new FakeResultCacheStore();
    const provider = new FakeModerationProvider();
    provider.setResult(
      ok({
        flagged: true,
        categories: ['harassment'],
        categoryScores: { harassment: 0.95 },
        model: 'omni-moderation-latest',
      }),
    );

    const res = await executeModeration(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        moderationProvider: provider,
        clock,
        newId: () => 'res-mod-1',
      },
      {
        content: 'some text',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-1',
      },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.flagged).toBe(true);
      expect(res.value.categories).toEqual(['harassment']);
      expect(res.value.cached).toBe(false);
    }

    expect(usage.settlements).toHaveLength(1);
    expect(usage.settlements[0]?.id).toBe('res-mod-1');
    expect(usage.settlements[0]?.actualCostMicroUsd).toBe(0);

    // Second call should hit cache without provider invocation
    const provider2 = new FakeModerationProvider();
    const resCached = await executeModeration(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        moderationProvider: provider2,
        clock,
        newId: () => 'res-mod-2',
      },
      {
        content: 'some text',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-2',
      },
    );

    expect(resCached.ok).toBe(true);
    if (resCached.ok) {
      expect(resCached.value.cached).toBe(true);
      expect(resCached.value.flagged).toBe(true);
    }
    expect(provider2.calls).toHaveLength(0);
  });

  it('uses existing ledger id and avoids re-settling when wasAlreadySettled is true', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    const usage = new FakeUsageStore();
    usage.setReserveResult(
      ok({
        id: 'existing-settled-ledger-id',
        status: 'settled',
        reservedCostMicroUsd: 0,
        wasAlreadySettled: true,
      }),
    );
    const cache = new FakeResultCacheStore();
    const provider = new FakeModerationProvider();

    const res = await executeModeration(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        moderationProvider: provider,
        clock,
        newId: () => 'generated-new-id',
      },
      {
        content: 'some text',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-settled',
      },
    );

    expect(res.ok).toBe(true);
    // Settlement must NOT be called again because wasAlreadySettled is true
    expect(usage.settlements).toHaveLength(0);
  });

  it('cancels usage with correct ledger id when provider fails', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    const usage = new FakeUsageStore();
    usage.setReserveResult(
      ok({
        id: 'matched-ledger-id',
        status: 'reserved',
        reservedCostMicroUsd: 0,
      }),
    );
    const cache = new FakeResultCacheStore();
    const provider = new FakeModerationProvider();
    provider.setResult(err(unavailable('Provider down')));

    const res = await executeModeration(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        moderationProvider: provider,
        clock,
        newId: () => 'unmatched-reservation-id',
      },
      {
        content: 'some text',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-fail',
      },
    );

    expect(res.ok).toBe(false);
    expect(usage.cancellations).toHaveLength(1);
    expect(usage.cancellations[0]?.id).toBe('matched-ledger-id');
  });

  it('rejects with UNAVAILABLE even when result is cached if kill switch is active', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    const usage = new FakeUsageStore();
    const cache = new FakeResultCacheStore();
    const provider = new FakeModerationProvider();

    const first = await executeModeration(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        moderationProvider: provider,
        clock,
        newId: () => 'res-mod-cache-1',
      },
      {
        content: 'cached content',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-cache-1',
      },
    );
    expect(first.ok).toBe(true);

    flags.setEnabled(false);
    const second = await executeModeration(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        moderationProvider: provider,
        clock,
        newId: () => 'res-mod-cache-2',
      },
      {
        content: 'cached content',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-cache-2',
      },
    );
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.error.code).toBe('UNAVAILABLE');
    }
  });
});
