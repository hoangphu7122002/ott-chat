import { describe, expect, it } from 'vitest';
import { isNeonHost, poolMax, poolTimeouts, tlsOptions } from '@platform/postgres/pool-options.js';

describe('poolTimeouts', () => {
  it('defaults to an 8 s connect timeout and a 15 s idle timeout', () => {
    expect(poolTimeouts({})).toEqual({ connect_timeout: 8, idle_timeout: 15 });
  });

  it('is overridable from the environment', () => {
    expect(poolTimeouts({ DB_CONNECT_TIMEOUT_SEC: '3', DB_IDLE_TIMEOUT_SEC: '5' })).toEqual({
      connect_timeout: 3,
      idle_timeout: 5,
    });
  });

  it.each(['', 'abc', '0', '-1', '1.5'])('falls back on a malformed value %j', (raw) => {
    expect(poolTimeouts({ DB_CONNECT_TIMEOUT_SEC: raw, DB_IDLE_TIMEOUT_SEC: raw })).toEqual({
      connect_timeout: 8,
      idle_timeout: 15,
    });
  });
});

describe('poolMax', () => {
  it('defaults to 5', () => {
    expect(poolMax({})).toBe(5);
  });

  it('is overridable with DB_POOL_MAX, e.g. 1 or a lower number for a direct URL', () => {
    expect(poolMax({ DB_POOL_MAX: '1' })).toBe(1);
    expect(poolMax({ DB_POOL_MAX: '2' })).toBe(2);
  });

  it.each(['', 'abc', '0', '-3', '2.5'])('falls back on a malformed value %j', (raw) => {
    expect(poolMax({ DB_POOL_MAX: raw })).toBe(5);
  });
});

const NEON_POOLER = 'postgresql://u:p@ep-cool-123-pooler.ap-southeast-1.aws.neon.tech/chat?sslmode=require';
const NEON_DIRECT = 'postgresql://u:p@ep-cool-123.ap-southeast-1.aws.neon.tech/chat?sslmode=require';
const SUPABASE = 'postgresql://u:p@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres';

describe('tlsOptions', () => {
  it("adds nothing by default: today's behaviour everywhere", () => {
    for (const url of [NEON_POOLER, NEON_DIRECT, SUPABASE]) expect(tlsOptions({}, url)).toEqual({});
  });

  it('adds nothing for DB_TLS=require, and for any value it does not know', () => {
    for (const raw of ['require', '', 'VERIFY', 'verify-full', 'true']) {
      expect(tlsOptions({ DB_TLS: raw }, NEON_POOLER)).toEqual({});
    }
  });

  it('verifies the certificate of Neon hosts, pooler and direct, under DB_TLS=verify', () => {
    expect(tlsOptions({ DB_TLS: 'verify' }, NEON_POOLER)).toEqual({ ssl: { rejectUnauthorized: true } });
    expect(tlsOptions({ DB_TLS: 'verify' }, NEON_DIRECT)).toEqual({ ssl: { rejectUnauthorized: true } });
  });

  it.each([
    ['Supabase pooler', SUPABASE],
    ['local Postgres', 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'],
    ['a look-alike host', 'postgresql://u:p@neon.tech.evil.example/db'],
    ['a host that merely ends in the letters', 'postgresql://u:p@notneon.tech/db'],
    ['an unparseable URL', 'not a url'],
  ])('leaves %s on require under DB_TLS=verify', (_name, url) => {
    expect(tlsOptions({ DB_TLS: 'verify' }, url)).toEqual({});
  });
});

describe('isNeonHost', () => {
  it('matches neon.tech and its subdomains only', () => {
    expect(isNeonHost(NEON_POOLER)).toBe(true);
    expect(isNeonHost('postgresql://u:p@neon.tech/db')).toBe(true);
    expect(isNeonHost(SUPABASE)).toBe(false);
  });
});
