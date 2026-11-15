import { describe, expect, it } from 'vitest';
import { classifyProviderError, ProviderErrorClassification } from '@ai/domain/provider-error.js';

describe('Provider Error Classification', () => {
  it('maps 429 with insufficient_quota to QuotaExceeded (non-retryable)', () => {
    const error = classifyProviderError(429, '{"error": {"type": "insufficient_quota"}}');
    expect(error.classification).toBe(ProviderErrorClassification.QuotaExceeded);
    expect(error.isRetryable).toBe(false);
  });

  it('maps standard 429 to RateLimited (retryable)', () => {
    const error = classifyProviderError(429, '{"error": {"message": "Rate limit reached"}}', '12');
    expect(error.classification).toBe(ProviderErrorClassification.RateLimited);
    expect(error.isRetryable).toBe(true);
    expect(error.retryAfterSec).toBe(12);
  });

  it('maps 401/403 to AuthenticationFailed (non-retryable)', () => {
    const error = classifyProviderError(401, 'Unauthorized');
    expect(error.classification).toBe(ProviderErrorClassification.AuthenticationFailed);
    expect(error.isRetryable).toBe(false);
  });

  it('maps 500/503 to ServerUnavailable (retryable)', () => {
    const error500 = classifyProviderError(500, 'Internal Server Error');
    expect(error500.classification).toBe(ProviderErrorClassification.ServerUnavailable);
    expect(error500.isRetryable).toBe(true);

    const error503 = classifyProviderError(503, 'Service Unavailable');
    expect(error503.classification).toBe(ProviderErrorClassification.ServerUnavailable);
    expect(error503.isRetryable).toBe(true);
  });

  it('maps 400 to InvalidRequest (non-retryable) unless API_KEY_INVALID', () => {
    const error = classifyProviderError(400, 'Bad Request');
    expect(error.classification).toBe(ProviderErrorClassification.InvalidRequest);
    expect(error.isRetryable).toBe(false);

    const badKey = classifyProviderError(400, 'API_KEY_INVALID: API key not valid');
    expect(badKey.classification).toBe(ProviderErrorClassification.AuthenticationFailed);
    expect(badKey.isRetryable).toBe(false);
  });

  it('maps Google 429 RESOURCE_EXHAUSTED with quota/billing to QuotaExceeded (non-retryable)', () => {
    const quotaErr = classifyProviderError(429, 'RESOURCE_EXHAUSTED: Quota exceeded for billing account');
    expect(quotaErr.classification).toBe(ProviderErrorClassification.QuotaExceeded);
    expect(quotaErr.isRetryable).toBe(false);

    const rateErr = classifyProviderError(429, 'RESOURCE_EXHAUSTED: Too many requests per minute');
    expect(rateErr.classification).toBe(ProviderErrorClassification.RateLimited);
    expect(rateErr.isRetryable).toBe(true);
  });
});
