import { AI_PRIVACY_NOTICE_VERSION } from '@ai/contract/api/ai';
import type { AiFeature, AiStatusResponse, RecordConsentResponse } from '@ai/contract/api/ai';
import type { ApiResult } from '@web/api';
import type { AiService, RecordAiConsentInput } from './aiService';

export interface MockAiServiceOptions {
  readonly enabled?: {
    readonly summarize?: boolean;
    readonly translate?: boolean;
    readonly smartReply?: boolean;
  };
  readonly initialConsent?: Partial<Record<AiFeature, boolean>>;
  readonly noticeVersion?: string;
}

/**
 * In-memory `AiService` behind `VITE_USE_MOCK_AI` (`ADR-007 §4`).
 * Tracks consent per feature for the signed-in user so UI flows and consent modals
 * work end-to-end without a running backend.
 */
export function createMockAiService(userId: string, options: MockAiServiceOptions = {}): AiService {
  const noticeVersion = options.noticeVersion ?? AI_PRIVACY_NOTICE_VERSION;
  const summarizeEnabled = options.enabled?.summarize ?? true;
  const translateEnabled = options.enabled?.translate ?? true;
  const smartReplyEnabled = options.enabled?.smartReply ?? true;
  const consentByFeature = new Map<AiFeature, boolean>([
    ['summarize', options.initialConsent?.summarize ?? false],
    ['translate', options.initialConsent?.translate ?? false],
    ['smart_reply', options.initialConsent?.smart_reply ?? false],
  ]);

  return {
    getStatus: async (): Promise<ApiResult<AiStatusResponse>> => ({
      ok: true,
      value: {
        summarize: {
          enabled: summarizeEnabled,
          hasConsent: consentByFeature.get('summarize') ?? false,
        },
        translate: {
          enabled: translateEnabled,
          hasConsent: consentByFeature.get('translate') ?? false,
        },
        smartReply: {
          enabled: smartReplyEnabled,
          hasConsent: consentByFeature.get('smart_reply') ?? false,
        },
        noticeVersion,
      },
    }),

    recordConsent: async (input: RecordAiConsentInput): Promise<ApiResult<RecordConsentResponse>> => {
      consentByFeature.set(input.feature, input.consented);
      return {
        ok: true,
        value: {
          userId,
          feature: input.feature,
          provider: input.provider ?? 'openai',
          noticeVersion: input.noticeVersion,
          consented: input.consented,
          recordedAt: new Date().toISOString(),
        },
      };
    },
  };
}
