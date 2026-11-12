import { ok, type AppError, type Result } from '@ott/kernel';
import type {
  CheckConsentRequest,
  CheckConsentResponse,
  RecordConsentRequest,
  RecordConsentResponse,
} from '@ai/contract/api/ai.js';
import { isConsentValid } from '@ai/domain/index.js';
import type { ConsentStore } from './ports.js';

export interface ConsentDeps {
  readonly consentStore: ConsentStore;
  readonly clock: { now(): Date };
}

export async function recordConsent(
  deps: ConsentDeps,
  request: RecordConsentRequest,
): Promise<Result<RecordConsentResponse, AppError>> {
  const now = deps.clock.now();
  const recorded = await deps.consentStore.recordConsent({
    userId: request.userId,
    feature: request.feature,
    provider: request.provider,
    noticeVersion: request.noticeVersion,
    consentedAt: now,
    revokedAt: request.consented ? undefined : now,
  });

  if (!recorded.ok) {
    return recorded;
  }

  return ok({
    userId: request.userId,
    feature: request.feature,
    provider: request.provider,
    noticeVersion: request.noticeVersion,
    consented: request.consented,
    recordedAt: now.toISOString(),
  });
}

export async function checkConsent(
  deps: ConsentDeps,
  request: CheckConsentRequest,
): Promise<Result<CheckConsentResponse, AppError>> {
  const consent = await deps.consentStore.findConsent(request.userId, request.feature, request.provider);
  if (!consent.ok) {
    return consent;
  }

  const isValid = isConsentValid(consent.value, request.feature);

  return ok({
    hasConsent: isValid,
    noticeVersion: consent.value?.noticeVersion,
    consentedAt: consent.value?.consentedAt.toISOString(),
  });
}
