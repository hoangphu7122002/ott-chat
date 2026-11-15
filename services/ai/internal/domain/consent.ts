import { requiresUserConsent, type AiFeature, type AiProvider } from './feature.js';

/** Current active privacy notice version for AI features */
export const CURRENT_PRIVACY_NOTICE_VERSION = '2026-11-15';

export interface ConsentRecord {
  readonly userId: string;
  readonly feature: AiFeature;
  readonly provider: AiProvider;
  readonly noticeVersion: string;
  readonly consentedAt: Date;
  readonly revokedAt?: Date | undefined;
}

export function isConsentValid(
  record: ConsentRecord | undefined,
  feature: AiFeature,
  requiredNoticeVersion = CURRENT_PRIVACY_NOTICE_VERSION,
): boolean {
  if (!requiresUserConsent(feature)) {
    return true; // No consent required for feature
  }

  if (!record) {
    return false;
  }

  if (record.revokedAt !== undefined) {
    return false;
  }

  // Version must match or be newer than required version
  return record.noticeVersion >= requiredNoticeVersion;
}
