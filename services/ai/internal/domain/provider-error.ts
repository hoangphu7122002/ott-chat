export const ProviderErrorClassification = {
  RateLimited: 'RATE_LIMITED',
  QuotaExceeded: 'QUOTA_EXCEEDED',
  AuthenticationFailed: 'AUTHENTICATION_FAILED',
  InvalidRequest: 'INVALID_REQUEST',
  ServerUnavailable: 'SERVER_UNAVAILABLE',
  Timeout: 'TIMEOUT',
  Unknown: 'UNKNOWN',
} as const;

export type ProviderErrorClassification =
  (typeof ProviderErrorClassification)[keyof typeof ProviderErrorClassification];

export interface ClassifiedProviderError {
  readonly classification: ProviderErrorClassification;
  readonly isRetryable: boolean;
  readonly message: string;
  readonly retryAfterSec?: number;
}

export function classifyProviderError(
  status: number,
  bodyText?: string,
  retryAfterHeader?: string,
): ClassifiedProviderError {
  let retryAfterSec: number | undefined;
  if (retryAfterHeader) {
    const parsed = Number.parseInt(retryAfterHeader, 10);
    if (!Number.isNaN(parsed) && parsed > 0) {
      retryAfterSec = parsed;
    }
  }

  // Check for quota exceeded or insufficient balance (e.g. OpenAI 429 with insufficient_quota,
  // or Google Gemini 429 RESOURCE_EXHAUSTED with quota/billing exhaustion)
  if (status === 429) {
    const lowerBody = bodyText?.toLowerCase() ?? '';
    const isGoogleQuotaExhausted =
      lowerBody.includes('resource_exhausted') &&
      (lowerBody.includes('quota') || lowerBody.includes('billing'));
    if (
      bodyText &&
      (bodyText.includes('insufficient_quota') ||
        bodyText.includes('quota_exceeded') ||
        isGoogleQuotaExhausted)
    ) {
      return {
        classification: ProviderErrorClassification.QuotaExceeded,
        isRetryable: false,
        message: 'AI provider account quota exceeded',
      };
    }
    return {
      classification: ProviderErrorClassification.RateLimited,
      isRetryable: true,
      message: 'AI provider rate limited',
      retryAfterSec: retryAfterSec ?? 5,
    };
  }

  if (status === 401 || status === 403 || (status === 400 && bodyText?.includes('API_KEY_INVALID'))) {
    return {
      classification: ProviderErrorClassification.AuthenticationFailed,
      isRetryable: false,
      message: 'AI provider authentication failed',
    };
  }

  if (status === 400 || status === 422) {
    return {
      classification: ProviderErrorClassification.InvalidRequest,
      isRetryable: false,
      message: 'Invalid request to AI provider',
    };
  }

  if (status === 408 || status === 504) {
    return {
      classification: ProviderErrorClassification.Timeout,
      isRetryable: true,
      message: 'AI provider timed out',
    };
  }

  if (status >= 500 && status <= 599) {
    return {
      classification: ProviderErrorClassification.ServerUnavailable,
      isRetryable: true,
      message: 'AI provider server unavailable',
      retryAfterSec: retryAfterSec ?? 3,
    };
  }

  return {
    classification: ProviderErrorClassification.Unknown,
    isRetryable: false,
    message: `AI provider error (status: ${status})`,
  };
}
