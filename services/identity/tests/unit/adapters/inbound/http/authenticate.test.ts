import { ok, err, appError, ErrorCode } from '@ott/kernel';
import { describe, expect, it, vi } from 'vitest';
import { authenticate } from '../../../../../internal/adapters/inbound/http/authenticate.js';
import type {
  HttpRequest,
  VerifyAccessToken,
} from '../../../../../internal/adapters/inbound/http/contract.js';

const request = (headers: Record<string, string | undefined>): HttpRequest => ({
  headers,
  params: {},
  query: {},
  body: undefined,
});

describe('authenticate', () => {
  it('rejects a request with no authorization header', async () => {
    const verify: VerifyAccessToken = vi.fn();
    const result = await authenticate(request({}), verify);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('UNAUTHORISED');
    expect(verify).not.toHaveBeenCalled();
  });

  it('rejects a header that is not a bearer token', async () => {
    const verify: VerifyAccessToken = vi.fn();
    const result = await authenticate(request({ authorization: 'Basic abc123' }), verify);
    expect(result.ok).toBe(false);
    expect(verify).not.toHaveBeenCalled();
  });

  it('passes the extracted token to verifyAccessToken and returns its result', async () => {
    const verify = vi.fn(async (token: string) =>
      token === 'good-token'
        ? ok({ userId: 'user-1', email: 'alice@example.com' })
        : err(appError(ErrorCode.Unauthorised, 'bad token')),
    );
    const result = await authenticate(request({ authorization: 'Bearer good-token' }), verify);
    expect(verify).toHaveBeenCalledWith('good-token');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.userId).toBe('user-1');
  });

  it('propagates a failed verification as-is', async () => {
    const verify: VerifyAccessToken = vi.fn(async () => err(appError(ErrorCode.Unauthorised, 'expired')));
    const result = await authenticate(request({ authorization: 'Bearer stale' }), verify);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toBe('expired');
  });
});
