import { describe, expect, it } from 'vitest';
import { ApiResultError, unwrapApiResult } from '@web/api';

describe('unwrapApiResult', () => {
  it('returns the value when the result is ok', () => {
    expect(unwrapApiResult({ ok: true, value: 42 })).toBe(42);
  });

  it('throws an ApiResultError — a real Error — when the result is not ok', () => {
    const apiError = { code: 'NOT_FOUND', message: 'no such contact' };

    expect(() => unwrapApiResult({ ok: false, error: apiError })).toThrow(ApiResultError);
    expect(() => unwrapApiResult({ ok: false, error: apiError })).toThrow('no such contact');
  });

  it('carries the original ApiError on .apiError, so a screen can still read the code', () => {
    const apiError = { code: 'NOT_FOUND', message: 'no such contact' };

    try {
      unwrapApiResult({ ok: false, error: apiError });
      expect.unreachable('should have thrown');
    } catch (thrown) {
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as ApiResultError).apiError).toEqual(apiError);
    }
  });
});
