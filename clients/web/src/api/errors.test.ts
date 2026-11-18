import { describe, expect, it } from 'vitest';
import { extractRateLimitDetail, toApiError } from './errors';

const axiosLike = (status: number, data: unknown) => ({
  isAxiosError: true,
  code: 'ERR_BAD_REQUEST',
  message: `Request failed with status code ${status}`,
  response: { status, data },
});

describe('toApiError', () => {
  it('reads the server envelope off an axios rejection', () => {
    const error = toApiError(axiosLike(403, { error: { code: 'FORBIDDEN', message: 'banned term' } }));
    expect(error).toEqual({ code: 'FORBIDDEN', message: 'banned term', status: 403 });
  });

  it('a rejection with no response is NETWORK', () => {
    expect(toApiError({ isAxiosError: true, code: 'ERR_NETWORK', message: 'Network Error' }).code).toBe(
      'NETWORK',
    );
  });

  it('is idempotent — the interceptor converts once, and apiCall must not turn that into NETWORK (W-7)', () => {
    const once = toApiError(axiosLike(403, { error: { code: 'FORBIDDEN', message: 'banned term' } }));
    expect(toApiError(once)).toEqual(once);
  });

  it('carries the envelope detail, so a block is told apart from any other 403 (C3)', () => {
    const error = toApiError(
      axiosLike(403, { error: { code: 'FORBIDDEN', message: 'refused', detail: { reason: 'BLOCKED' } } }),
    );
    expect(error).toEqual({
      code: 'FORBIDDEN',
      message: 'refused',
      status: 403,
      detail: { reason: 'BLOCKED' },
    });
  });

  it('leaves detail absent when the server sent none, or sent something that is not an object', () => {
    expect('detail' in toApiError(axiosLike(403, { error: { code: 'FORBIDDEN', message: 'x' } }))).toBe(
      false,
    );
    for (const detail of ['BLOCKED', 42, null, ['BLOCKED']]) {
      const error = toApiError(axiosLike(403, { error: { code: 'FORBIDDEN', message: 'x', detail } }));
      expect('detail' in error).toBe(false);
    }
  });

  describe('429 (E06, FR-11.1)', () => {
    const limited = (data: unknown, headers?: Record<string, unknown>) => ({
      ...axiosLike(429, data),
      response: { status: 429, data, ...(headers === undefined ? {} : { headers }) },
    });

    it('maps our envelope to RATE_LIMITED with its retryAfterSec', () => {
      const error = toApiError(
        limited({ error: { code: 'RATE_LIMITED', message: 'slow', detail: { retryAfterSec: 12 } } }),
      );
      expect(error).toMatchObject({ code: 'RATE_LIMITED', status: 429, detail: { retryAfterSec: 12 } });
      expect(extractRateLimitDetail(error)).toEqual({ retryAfterSec: 12 });
    });

    it('takes the wait from the Retry-After header when the body did not say', () => {
      const error = toApiError(
        limited({ error: { code: 'RATE_LIMITED', message: 'slow' } }, { 'retry-after': '7' }),
      );
      expect(extractRateLimitDetail(error)).toEqual({ retryAfterSec: 7 });
    });

    it('the body wins over the header', () => {
      const error = toApiError(
        limited(
          { error: { code: 'RATE_LIMITED', message: 's', detail: { retryAfterSec: 3 } } },
          { 'retry-after': '99' },
        ),
      );
      expect(extractRateLimitDetail(error)).toEqual({ retryAfterSec: 3 });
    });

    it("API Gateway's own throttle ({ message } only, no header) is still a 429 with no wait given", () => {
      const error = toApiError(limited({ message: 'Too Many Requests' }));
      expect(error.status).toBe(429);
      expect(extractRateLimitDetail(error)).toEqual({});
    });

    it('ignores a Retry-After that is not a non-negative number, and one on a non-429', () => {
      expect(
        extractRateLimitDetail(
          toApiError(limited({ error: { code: 'RATE_LIMITED', message: 's' } }, { 'retry-after': 'soon' })),
        ),
      ).toEqual({});
      const other = toApiError({
        ...axiosLike(503, { error: { code: 'UNAVAILABLE', message: 'x' } }),
        response: {
          status: 503,
          data: { error: { code: 'UNAVAILABLE', message: 'x' } },
          headers: { 'retry-after': '5' },
        },
      });
      expect('detail' in other).toBe(false);
    });
  });

  it('drops a reason that is not a string', () => {
    const error = toApiError(
      axiosLike(403, { error: { code: 'FORBIDDEN', message: 'x', detail: { reason: 7, n: 1 } } }),
    );
    expect(error.detail).toEqual({ n: 1 });
  });
});

describe('extractRateLimitDetail', () => {
  it('returns undefined when error is not a rate limit error', () => {
    expect(extractRateLimitDetail({ code: 'FORBIDDEN', message: 'forbidden', status: 403 })).toBeUndefined();
  });

  it('extracts valid retryAfterSec, resetAt, and scope from 429 error detail', () => {
    const detail = extractRateLimitDetail({
      code: 'RATE_LIMITED',
      message: 'Quota exceeded',
      status: 429,
      detail: { retryAfterSec: 120, resetAt: '2026-11-11T00:00:00.000Z', scope: 'user_daily' },
    });
    expect(detail).toEqual({
      retryAfterSec: 120,
      resetAt: '2026-11-11T00:00:00.000Z',
      scope: 'user_daily',
    });
  });

  it('ignores malformed fields while keeping valid ones', () => {
    const detail = extractRateLimitDetail({
      code: 'RATE_LIMITED',
      message: 'Quota exceeded',
      status: 429,
      detail: { retryAfterSec: -5, resetAt: 'not-a-date', scope: 'global_monthly' },
    });
    expect(detail).toEqual({ scope: 'global_monthly' });
    expect('retryAfterSec' in (detail ?? {})).toBe(false);
    expect('resetAt' in (detail ?? {})).toBe(false);
  });
});
