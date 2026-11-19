import { describe, expect, it } from 'vitest';
import { ApiResultError, toApiError, unwrapApiResult } from './errors';

describe('toApiError', () => {
  it('reads the server envelope and the status', () => {
    const cause = { response: { status: 403, data: { error: { code: 'FORBIDDEN', message: 'no' } } } };
    expect(toApiError(cause)).toEqual({ code: 'FORBIDDEN', message: 'no', status: 403 });
  });

  it('carries detail.reason when the server names one (D-161)', () => {
    const cause = {
      response: {
        status: 409,
        data: { error: { code: 'CONFLICT', message: 'm', detail: { reason: 'SUPERADMIN_PROTECTED' } } },
      },
    };
    expect(toApiError(cause)).toEqual({
      code: 'CONFLICT',
      message: 'm',
      status: 409,
      reason: 'SUPERADMIN_PROTECTED',
    });
  });

  it('a failure with no response is NETWORK and carries no status', () => {
    const error = toApiError(new Error('boom'));
    expect(error.code).toBe('NETWORK');
    expect('status' in error).toBe(false);
  });

  it('falls back when the body is not an envelope', () => {
    expect(toApiError({ response: { status: 502, data: '<html>' } })).toEqual({
      code: 'INTERNAL',
      message: 'Something went wrong.',
      status: 502,
    });
  });
});

describe('unwrapApiResult', () => {
  it('returns the value, or throws an error carrying the ApiError', () => {
    expect(unwrapApiResult({ ok: true, value: 3 })).toBe(3);
    const error = { code: 'X', message: 'm', status: 500 };
    expect(() => unwrapApiResult({ ok: false, error })).toThrow(ApiResultError);
  });
});
