import { describe, expect, it } from 'vitest';
import { checkOrigin, readOriginVerifyConfig, type HttpRequest } from '@ott/platform/http';

const request = (headers: Record<string, string | undefined>): HttpRequest => ({
  headers,
  params: {},
  query: {},
  body: undefined,
});

describe('readOriginVerifyConfig', () => {
  it('is off when neither variable is set — the local case, and not an error', () => {
    expect(readOriginVerifyConfig({})).toBeUndefined();
  });

  it('is off when only the name is set', () => {
    expect(readOriginVerifyConfig({ ORIGIN_VERIFY_HEADER_NAME: 'X-Ott-Origin-Verify' })).toBeUndefined();
  });

  it('is off when only the value is set', () => {
    expect(readOriginVerifyConfig({ ORIGIN_VERIFY_HEADER_VALUE: 'secret' })).toBeUndefined();
  });

  it('lowercases the header name, because that is how both transports deliver it', () => {
    const config = readOriginVerifyConfig({
      ORIGIN_VERIFY_HEADER_NAME: 'X-Ott-Origin-Verify',
      ORIGIN_VERIFY_HEADER_VALUE: 'secret',
    });
    expect(config).toEqual({ headerName: 'x-ott-origin-verify', headerValue: 'secret' });
  });
});

describe('checkOrigin', () => {
  const config = { headerName: 'x-ott-origin-verify', headerValue: 'the-secret' };

  it('allows everything when the check is off', () => {
    expect(checkOrigin(request({}), undefined)).toBeUndefined();
  });

  it('allows a request carrying the right value', () => {
    expect(checkOrigin(request({ 'x-ott-origin-verify': 'the-secret' }), config)).toBeUndefined();
  });

  it('refuses a request with no header at all — the direct-to-API-Gateway case', () => {
    const error = checkOrigin(request({}), config);
    expect(error?.code).toBe('FORBIDDEN');
  });

  it('refuses a wrong value', () => {
    expect(checkOrigin(request({ 'x-ott-origin-verify': 'guess' }), config)?.code).toBe('FORBIDDEN');
  });

  it('refuses a value that is only a prefix of the right one', () => {
    expect(checkOrigin(request({ 'x-ott-origin-verify': 'the-sec' }), config)?.code).toBe('FORBIDDEN');
  });

  it('says nothing about what was missing', () => {
    // Someone probing this endpoint should learn that they are not allowed in,
    // not what they would have to change to get in.
    expect(checkOrigin(request({}), config)?.message).toBe('forbidden');
  });
});
