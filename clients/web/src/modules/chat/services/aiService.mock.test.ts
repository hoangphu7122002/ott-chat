import { describe, expect, it } from 'vitest';
import { AI_PRIVACY_NOTICE_VERSION } from '@ai/contract/api/ai';
import { createMockAiService } from './aiService.mock';

describe('createMockAiService', () => {
  it('starts with unconsented enabled features and flips consent when recorded', async () => {
    const service = createMockAiService('u1');

    const initial = await service.getStatus();
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;
    expect(initial.value).toEqual({
      summarize: { enabled: true, hasConsent: false },
      translate: { enabled: true, hasConsent: false },
      smartReply: { enabled: true, hasConsent: false },
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
    });

    const recorded = await service.recordConsent({
      feature: 'translate',
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
      consented: true,
    });
    expect(recorded.ok).toBe(true);

    const updated = await service.getStatus();
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.value.translate.hasConsent).toBe(true);
    expect(updated.value.summarize.hasConsent).toBe(false);
    expect(updated.value.smartReply.hasConsent).toBe(false);
  });
});
