import { describe, expect, it } from 'vitest';
import { checkConsent, recordConsent } from '@ai/application/record-consent.js';
import { FakeConsentStore } from '@ai/tests/unit/fakes.js';

describe('recordConsent and checkConsent Use Cases', () => {
  const clock = { now: () => new Date('2026-11-05T00:00:00Z') };

  it('records consent and verifies checkConsent reflects it', async () => {
    const consentStore = new FakeConsentStore();

    const recordRes = await recordConsent(
      { consentStore, clock },
      {
        userId: 'usr-1',
        feature: 'smart_reply',
        provider: 'openai',
        noticeVersion: '2026-11-01',
        consented: true,
      },
    );

    expect(recordRes.ok).toBe(true);
    if (recordRes.ok) {
      expect(recordRes.value.consented).toBe(true);
      expect(recordRes.value.noticeVersion).toBe('2026-11-01');
      expect(recordRes.value.recordedAt).toBe('2026-11-05T00:00:00.000Z');
    }

    const checkRes = await checkConsent(
      { consentStore, clock },
      {
        userId: 'usr-1',
        feature: 'smart_reply',
        provider: 'openai',
      },
    );

    expect(checkRes.ok).toBe(true);
    if (checkRes.ok) {
      expect(checkRes.value.hasConsent).toBe(true);
      expect(checkRes.value.noticeVersion).toBe('2026-11-01');
    }
  });

  it('records revocation and verifies checkConsent returns false', async () => {
    const consentStore = new FakeConsentStore();

    await recordConsent(
      { consentStore, clock },
      {
        userId: 'usr-1',
        feature: 'summarize',
        provider: 'openai',
        noticeVersion: '2026-11-01',
        consented: true,
      },
    );

    // Revoke
    const revokeRes = await recordConsent(
      { consentStore, clock },
      {
        userId: 'usr-1',
        feature: 'summarize',
        provider: 'openai',
        noticeVersion: '2026-11-01',
        consented: false,
      },
    );

    expect(revokeRes.ok).toBe(true);
    if (revokeRes.ok) {
      expect(revokeRes.value.consented).toBe(false);
    }

    const checkRes = await checkConsent(
      { consentStore, clock },
      {
        userId: 'usr-1',
        feature: 'summarize',
        provider: 'openai',
      },
    );

    expect(checkRes.ok).toBe(true);
    if (checkRes.ok) {
      expect(checkRes.value.hasConsent).toBe(false);
    }
  });
});
