import { describe, expect, it } from 'vitest';
import { isConsentValid, CURRENT_PRIVACY_NOTICE_VERSION } from '@ai/domain/consent.js';
import { requiresUserConsent } from '@ai/domain/feature.js';
import { AI_PRIVACY_NOTICE_VERSION, AI_PRIVACY_NOTICE_TEXT } from '@ai/contract/api/ai.js';

describe('AI Consent Rules', () => {
  it('aligns contract privacy notice version and text', () => {
    expect(AI_PRIVACY_NOTICE_VERSION).toBe(CURRENT_PRIVACY_NOTICE_VERSION);
    expect(AI_PRIVACY_NOTICE_TEXT.en.length).toBeGreaterThan(20);
    expect(AI_PRIVACY_NOTICE_TEXT.vi.length).toBeGreaterThan(20);
  });

  it('moderation does not require consent', () => {
    expect(requiresUserConsent('moderation')).toBe(false);
    expect(isConsentValid(undefined, 'moderation')).toBe(true);
  });

  it('generative features require valid consent', () => {
    expect(requiresUserConsent('smart_reply')).toBe(true);
    expect(requiresUserConsent('summarize')).toBe(true);
    expect(requiresUserConsent('translate')).toBe(true);
    expect(requiresUserConsent('embedding')).toBe(true);
    expect(requiresUserConsent('transcription')).toBe(true);

    expect(isConsentValid(undefined, 'smart_reply')).toBe(false);
    expect(isConsentValid(undefined, 'translate')).toBe(false);
  });

  it('rejects revoked consent', () => {
    const revokedRecord = {
      userId: 'usr-1',
      feature: 'smart_reply' as const,
      provider: 'openai' as const,
      noticeVersion: '2026-11-01',
      consentedAt: new Date(),
      revokedAt: new Date(),
    };
    expect(isConsentValid(revokedRecord, 'smart_reply')).toBe(false);
  });

  it('validates privacy notice version', () => {
    const oldNotice = {
      userId: 'usr-1',
      feature: 'smart_reply' as const,
      provider: 'openai' as const,
      noticeVersion: '2026-01-01',
      consentedAt: new Date(),
    };
    expect(isConsentValid(oldNotice, 'smart_reply', '2026-11-01')).toBe(false);

    const currentNotice = {
      ...oldNotice,
      noticeVersion: '2026-11-01',
    };
    expect(isConsentValid(currentNotice, 'smart_reply', '2026-11-01')).toBe(true);
  });
});
