import { describe, expect, it } from 'vitest';
import { poolMax, poolTimeouts } from '@platform/postgres/pool-options.js';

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
