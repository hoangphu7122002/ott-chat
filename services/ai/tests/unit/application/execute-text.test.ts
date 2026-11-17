import { describe, expect, it } from 'vitest';
import { err, ok, unavailable } from '@ott/kernel';
import { executeText } from '@ai/application/execute-text.js';
import { CURRENT_PRIVACY_NOTICE_VERSION } from '@ai/domain/consent.js';
import {
  FakeConsentStore,
  FakeFeatureFlagReader,
  FakeResultCacheStore,
  FakeTextProvider,
  FakeUsageStore,
} from '@ai/tests/unit/fakes.js';

describe('executeText Use Case', () => {
  const clock = { now: () => new Date('2026-11-05T00:00:00Z') };

  it('generates text, calculates actual cost, settles usage, and caches result', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    await consent.recordConsent({
      userId: 'usr-1',
      feature: 'smart_reply',
      provider: 'openai',
      noticeVersion: CURRENT_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-05T00:00:00Z'),
    });
    const usage = new FakeUsageStore();
    const cache = new FakeResultCacheStore();
    const textProvider = new FakeTextProvider();
    textProvider.setResult(
      ok({
        text: 'hello world response',
        inputTokens: 1000,
        outputTokens: 500,
        model: 'gpt-4o-mini',
      }),
    );

    const res = await executeText(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        textProvider,
        clock,
        newId: () => 'res-text-1',
      },
      {
        feature: 'smart_reply',
        prompt: 'say hello',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-text-1',
      },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.text).toBe('hello world response');
      expect(res.value.inputTokens).toBe(1000);
      expect(res.value.outputTokens).toBe(500);
      expect(res.value.cached).toBe(false);
    }

    expect(usage.settlements).toHaveLength(1);
    expect(usage.settlements[0]?.id).toBe('res-text-1');
    // gpt-4o-mini: 1000 input (150 micro-USD) + 500 output (300 micro-USD) = 450 micro-USD
    expect(usage.settlements[0]?.actualCostMicroUsd).toBe(450);

    // Second call should hit cache without provider call
    const textProvider2 = new FakeTextProvider();
    const resCached = await executeText(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        textProvider: textProvider2,
        clock,
        newId: () => 'res-text-2',
      },
      {
        feature: 'smart_reply',
        prompt: 'say hello',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-text-2',
      },
    );

    expect(resCached.ok).toBe(true);
    if (resCached.ok) {
      expect(resCached.value.cached).toBe(true);
      expect(resCached.value.text).toBe('hello world response');
    }
    expect(textProvider2.calls).toHaveLength(0);
  });

  it('cancels usage with correct ledger id when provider fails', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    await consent.recordConsent({
      userId: 'usr-1',
      feature: 'summarize',
      provider: 'openai',
      noticeVersion: CURRENT_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-05T00:00:00Z'),
    });
    const usage = new FakeUsageStore();
    usage.setReserveResult(
      ok({
        id: 'matched-text-ledger-id',
        status: 'reserved',
        reservedCostMicroUsd: 100,
      }),
    );
    const cache = new FakeResultCacheStore();
    const textProvider = new FakeTextProvider();
    textProvider.setResult(err(unavailable('OpenAI rate limit')));

    const res = await executeText(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        textProvider,
        clock,
        newId: () => 'generated-res-id',
      },
      {
        feature: 'summarize',
        prompt: 'long conversation text',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-sum-fail',
      },
    );

    expect(res.ok).toBe(false);
    expect(usage.cancellations).toHaveLength(1);
    expect(usage.cancellations[0]?.id).toBe('matched-text-ledger-id');
  });

  it('rejects without calling provider when user has not consented', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    const usage = new FakeUsageStore();
    const cache = new FakeResultCacheStore();
    const textProvider = new FakeTextProvider();

    const res = await executeText(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        textProvider,
        clock,
        newId: () => 'res-no-consent',
      },
      {
        feature: 'smart_reply',
        prompt: 'say hello',
        callerUserId: 'usr-no-consent',
        idempotencyKey: 'idem-no-consent',
      },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('FORBIDDEN');
    }
    expect(textProvider.calls).toHaveLength(0);
  });

  it('does not serve cached result when kill switch is active or user has not consented', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    await consent.recordConsent({
      userId: 'usr-1',
      feature: 'smart_reply',
      provider: 'openai',
      noticeVersion: CURRENT_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-05T00:00:00Z'),
    });
    const usage = new FakeUsageStore();
    const cache = new FakeResultCacheStore();
    const textProvider = new FakeTextProvider();

    // Populate cache via usr-1
    const first = await executeText(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        textProvider,
        clock,
        newId: () => 'res-cache-1',
      },
      {
        feature: 'smart_reply',
        prompt: 'shared prompt',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-cache-1',
      },
    );
    expect(first.ok).toBe(true);

    // usr-2 (no consent) must be rejected with FORBIDDEN even though prompt is cached
    const unconsented = await executeText(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        textProvider,
        clock,
        newId: () => 'res-cache-2',
      },
      {
        feature: 'smart_reply',
        prompt: 'shared prompt',
        callerUserId: 'usr-2',
        idempotencyKey: 'idem-cache-2',
      },
    );
    expect(unconsented.ok).toBe(false);
    if (!unconsented.ok) {
      expect(unconsented.error.code).toBe('FORBIDDEN');
    }

    // Disabling feature flag must reject with UNAVAILABLE even for consented usr-1 on cached prompt
    flags.setEnabled(false);
    const killed = await executeText(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        textProvider,
        clock,
        newId: () => 'res-cache-3',
      },
      {
        feature: 'smart_reply',
        prompt: 'shared prompt',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-cache-3',
      },
    );
    expect(killed.ok).toBe(false);
    if (!killed.ok) {
      expect(killed.error.code).toBe('UNAVAILABLE');
    }
  });

  it('executes with provider: google using gemini-3.8-flash consent, pricing, and response metadata', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    await consent.recordConsent({
      userId: 'usr-1',
      feature: 'translate',
      provider: 'google',
      noticeVersion: CURRENT_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-15T00:00:00Z'),
    });
    const usage = new FakeUsageStore();
    const cache = new FakeResultCacheStore();
    const textProvider = new FakeTextProvider();
    textProvider.setResult(
      ok({
        text: 'Xin chào thế giới',
        inputTokens: 1_000,
        outputTokens: 500,
        model: 'gemini-3.8-flash',
      }),
    );

    const res = await executeText(
      {
        featureFlags: flags,
        consentStore: consent,
        usageStore: usage,
        resultCache: cache,
        textProvider,
        provider: 'google',
        clock,
        newId: () => 'res-google-txt-1',
      },
      {
        feature: 'translate',
        prompt: 'Hello world',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-google-txt-1',
      },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.provider).toBe('google');
      expect(res.value.model).toBe('gemini-3.8-flash');
    }
    expect(usage.reservations[0]?.provider).toBe('google');
    // gemini-3.8-flash: 1000 input (1500) + 500 output (3750) = 5250 micro-USD
    expect(usage.settlements[0]?.actualCostMicroUsd).toBe(5_250);
  });
});
