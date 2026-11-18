import { describe, expect, it } from 'vitest';
import { appError, err, ErrorCode } from '@ott/kernel';
import { AI_PRIVACY_NOTICE_VERSION } from '@ai/contract/api/ai.js';
import { checkAiStatus } from '@ai/application/check-ai-status.js';
import { FakeConsentStore, FakeFeatureFlagReader } from '@ai/tests/unit/fakes.js';

describe('checkAiStatus Use Case', () => {
  it('returns per-feature kill switch flags, consent status, and current noticeVersion', async () => {
    const featureFlags = new FakeFeatureFlagReader();
    const consentStore = new FakeConsentStore();

    featureFlags.setFeature('translate', true);
    featureFlags.setFeature('summarize', false);
    featureFlags.setFeature('smart_reply', true);

    await consentStore.recordConsent({
      userId: 'usr-1',
      feature: 'translate',
      provider: 'openai',
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-10T00:00:00Z'),
    });
    await consentStore.recordConsent({
      userId: 'usr-1',
      feature: 'smart_reply',
      provider: 'openai',
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-10T00:00:00Z'),
    });

    const res = await checkAiStatus({ featureFlags, consentStore }, 'usr-1');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toEqual({
        translate: { enabled: true, hasConsent: true },
        summarize: { enabled: false, hasConsent: false },
        smartReply: { enabled: true, hasConsent: true },
        noticeVersion: AI_PRIVACY_NOTICE_VERSION,
      });
    }
  });

  it('treats outdated noticeVersion or revoked consent as hasConsent: false', async () => {
    const featureFlags = new FakeFeatureFlagReader();
    const consentStore = new FakeConsentStore();

    await consentStore.recordConsent({
      userId: 'usr-1',
      feature: 'translate',
      provider: 'openai',
      noticeVersion: '2026-11-01',
      consentedAt: new Date('2026-11-01T00:00:00Z'),
    });
    await consentStore.recordConsent({
      userId: 'usr-1',
      feature: 'summarize',
      provider: 'openai',
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-10T00:00:00Z'),
      revokedAt: new Date('2026-11-10T01:00:00Z'),
    });

    const res = await checkAiStatus({ featureFlags, consentStore }, 'usr-1');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.translate.hasConsent).toBe(false);
      expect(res.value.summarize.hasConsent).toBe(false);
    }
  });

  it('propagates consentStore failures', async () => {
    const featureFlags = new FakeFeatureFlagReader();
    const consentStore = new FakeConsentStore();
    consentStore.findConsent = async () => err(appError(ErrorCode.Internal, 'db failure'));

    const res = await checkAiStatus({ featureFlags, consentStore }, 'usr-1');
    expect(res.ok).toBe(false);
  });

  it('checks consent against deps.provider when configured to google', async () => {
    const featureFlags = new FakeFeatureFlagReader();
    const consentStore = new FakeConsentStore();

    await consentStore.recordConsent({
      userId: 'usr-1',
      feature: 'translate',
      provider: 'google',
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-15T00:00:00Z'),
    });

    const googleRes = await checkAiStatus({ featureFlags, consentStore, provider: 'google' }, 'usr-1');
    expect(googleRes.ok).toBe(true);
    if (googleRes.ok) {
      expect(googleRes.value.translate.hasConsent).toBe(true);
      expect(googleRes.value.summarize.hasConsent).toBe(false);
    }

    const openAiRes = await checkAiStatus({ featureFlags, consentStore, provider: 'openai' }, 'usr-1');
    expect(openAiRes.ok).toBe(true);
    if (openAiRes.ok) {
      expect(openAiRes.value.translate.hasConsent).toBe(false);
    }
  });
});
