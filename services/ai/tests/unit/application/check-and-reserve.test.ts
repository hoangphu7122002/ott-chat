import { describe, expect, it } from 'vitest';
import { checkAndReserve } from '@ai/application/check-and-reserve.js';
import { CURRENT_PRIVACY_NOTICE_VERSION } from '@ai/domain/consent.js';
import { FakeConsentStore, FakeFeatureFlagReader, FakeUsageStore } from '@ai/tests/unit/fakes.js';

describe('checkAndReserve Guardrail Use Case', () => {
  const clock = { now: () => new Date('2026-11-05T00:00:00Z') };

  it('rejects with UNAVAILABLE when feature flag is disabled', async () => {
    const flags = new FakeFeatureFlagReader();
    flags.setEnabled(false);
    const consent = new FakeConsentStore();
    const usage = new FakeUsageStore();

    const res = await checkAndReserve(
      { featureFlags: flags, consentStore: consent, usageStore: usage, clock },
      {
        id: 'res-1',
        callerService: 'chat',
        callerUserId: 'usr-1',
        feature: 'smart_reply',
        provider: 'openai',
        model: 'gpt-4o-mini',
        promptLengthChars: 100,
        idempotencyKey: 'idem-1',
      },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('UNAVAILABLE');
    }
  });

  it('rejects with FORBIDDEN when user has not consented to generative AI feature', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    const usage = new FakeUsageStore();

    const res = await checkAndReserve(
      { featureFlags: flags, consentStore: consent, usageStore: usage, clock },
      {
        id: 'res-1',
        callerService: 'chat',
        callerUserId: 'usr-1',
        feature: 'smart_reply',
        provider: 'openai',
        model: 'gpt-4o-mini',
        promptLengthChars: 100,
        idempotencyKey: 'idem-1',
      },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('FORBIDDEN');
    }
  });

  it('succeeds for moderation without user consent', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    const usage = new FakeUsageStore();

    const res = await checkAndReserve(
      { featureFlags: flags, consentStore: consent, usageStore: usage, clock },
      {
        id: 'res-1',
        callerService: 'moderation',
        callerUserId: 'usr-1',
        feature: 'moderation',
        provider: 'openai',
        model: 'omni-moderation-latest',
        promptLengthChars: 100,
        idempotencyKey: 'idem-1',
      },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.reservedCostMicroUsd).toBe(0);
    }
    expect(usage.reservations).toHaveLength(1);
    expect(usage.reservations[0]?.callerService).toBe('moderation');
  });

  it('succeeds for generative feature when user has valid consent', async () => {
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

    const res = await checkAndReserve(
      { featureFlags: flags, consentStore: consent, usageStore: usage, clock },
      {
        id: 'res-2',
        callerService: 'chat',
        callerUserId: 'usr-1',
        feature: 'smart_reply',
        provider: 'openai',
        model: 'gpt-4o-mini',
        promptLengthChars: 300,
        idempotencyKey: 'idem-2',
      },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.reservedCostMicroUsd).toBeGreaterThan(0);
    }
  });

  it('estimates worst-case reservation cost using params.provider pricing', async () => {
    const flags = new FakeFeatureFlagReader();
    const consent = new FakeConsentStore();
    await consent.recordConsent({
      userId: 'usr-1',
      feature: 'summarize',
      provider: 'google',
      noticeVersion: CURRENT_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-05T00:00:00Z'),
    });
    const usage = new FakeUsageStore();

    const res = await checkAndReserve(
      { featureFlags: flags, consentStore: consent, usageStore: usage, clock },
      {
        id: 'res-google-1',
        callerService: 'chat',
        callerUserId: 'usr-1',
        feature: 'summarize',
        provider: 'google',
        model: 'gemini-3.8-flash',
        promptLengthChars: 3000,
        idempotencyKey: 'idem-google-1',
      },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.reservedCostMicroUsd).toBe(18_348); // see pricing.test.ts
    }
    expect(usage.reservations[0]?.provider).toBe('google');
    expect(usage.reservations[0]?.model).toBe('gemini-3.8-flash');
  });
});
