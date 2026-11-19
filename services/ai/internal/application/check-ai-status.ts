import { ok, type AppError, type Result } from '@ott/kernel';
import { AI_PRIVACY_NOTICE_VERSION, type AiProvider, type AiStatusResponse } from '@ai/contract/api/ai.js';
import { isConsentValid } from '@ai/domain/index.js';
import type { ConsentStore, FeatureFlagReader } from './ports.js';

export interface CheckAiStatusDeps {
  readonly featureFlags: FeatureFlagReader;
  readonly consentStore: ConsentStore;
  readonly provider?: AiProvider | undefined;
}

export async function checkAiStatus(
  deps: CheckAiStatusDeps,
  userId: string,
): Promise<Result<AiStatusResponse, AppError>> {
  const provider = deps.provider ?? 'openai';
  const [
    summarizeEnabled,
    translateEnabled,
    smartReplyEnabled,
    summarizeConsentRes,
    translateConsentRes,
    smartReplyConsentRes,
  ] = await Promise.all([
    deps.featureFlags.isFeatureEnabled('summarize'),
    deps.featureFlags.isFeatureEnabled('translate'),
    deps.featureFlags.isFeatureEnabled('smart_reply'),
    deps.consentStore.findConsent(userId, 'summarize', provider),
    deps.consentStore.findConsent(userId, 'translate', provider),
    deps.consentStore.findConsent(userId, 'smart_reply', provider),
  ]);

  if (!summarizeConsentRes.ok) {
    return summarizeConsentRes;
  }
  if (!translateConsentRes.ok) {
    return translateConsentRes;
  }
  if (!smartReplyConsentRes.ok) {
    return smartReplyConsentRes;
  }

  return ok({
    summarize: {
      enabled: summarizeEnabled,
      hasConsent: isConsentValid(summarizeConsentRes.value, 'summarize'),
    },
    translate: {
      enabled: translateEnabled,
      hasConsent: isConsentValid(translateConsentRes.value, 'translate'),
    },
    smartReply: {
      enabled: smartReplyEnabled,
      hasConsent: isConsentValid(smartReplyConsentRes.value, 'smart_reply'),
    },
    noticeVersion: AI_PRIVACY_NOTICE_VERSION,
  });
}
