import { describe, expect, it } from 'vitest';
import { toApiError } from './errors';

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
});
