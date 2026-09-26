import { describe, expect, it } from 'vitest';
import {
  checkServiceToken,
  readServiceTokenConfig,
  SERVICE_TOKEN_HEADER,
  type HttpRequest,
} from '@ott/platform/http';

const request = (headers: Record<string, string | undefined>): HttpRequest => ({
  headers,
  params: {},
  query: {},
  body: undefined,
});

const configured = readServiceTokenConfig({ SERVICE_TOKEN: 'the-real-token' });

describe('readServiceTokenConfig', () => {
  it('is off when the variable is absent — the local case, and not an error', () => {
    expect(readServiceTokenConfig({})).toBeUndefined();
  });

  it('is off when the variable is set but empty', () => {
    // An empty secret that looked configured would accept every caller.
    expect(readServiceTokenConfig({ SERVICE_TOKEN: '' })).toBeUndefined();
  });
});

describe('checkServiceToken', () => {
  it('accepts a request presenting the configured token', () => {
    expect(checkServiceToken(request({ [SERVICE_TOKEN_HEADER]: 'the-real-token' }), configured)).toBe(
      'service',
    );
  });

  it('reports a request with no token as absent, so the route can fall through to a user', () => {
    expect(checkServiceToken(request({}), configured)).toBe('absent');
  });

  it('treats an empty header the same as no header', () => {
    expect(checkServiceToken(request({ [SERVICE_TOKEN_HEADER]: '' }), configured)).toBe('absent');
  });

  it('reports a wrong token as invalid — never as absent', () => {
    // The distinction this whole three-valued return exists for. Folding
    // 'invalid' into 'absent' would send a caller who failed *service*
    // authentication a 401 about a bearer token it never offered.
    expect(checkServiceToken(request({ [SERVICE_TOKEN_HEADER]: 'guessed' }), configured)).toBe('invalid');
  });

  it('reports a token of the right length but wrong content as invalid', () => {
    // The constant-time compare returns early on a length mismatch, so a
    // same-length wrong token is the case that actually exercises the loop.
    expect(checkServiceToken(request({ [SERVICE_TOKEN_HEADER]: 'the-real-tokeX' }), configured)).toBe(
      'invalid',
    );
  });

  it('rejects a claimed service caller when no token is configured at all', () => {
    // An environment that was never given the secret must not accept anyone
    // claiming to be a service. Absent config means "nobody may be a service",
    // never "skip the check".
    expect(checkServiceToken(request({ [SERVICE_TOKEN_HEADER]: 'anything' }), undefined)).toBe('invalid');
  });

  it('still reports absent when nothing is configured and nothing is presented', () => {
    expect(checkServiceToken(request({}), undefined)).toBe('absent');
  });
});
