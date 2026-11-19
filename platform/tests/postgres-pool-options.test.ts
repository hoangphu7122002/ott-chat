import { describe, expect, it } from 'vitest';
import { poolTimeouts } from '@platform/postgres/pool-options.js';

describe('poolTimeouts', () => {
  it('defaults to an 8 s connect timeout and a 20 s idle timeout', () => {
    expect(poolTimeouts({})).toEqual({ connect_timeout: 8, idle_timeout: 20 });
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
      idle_timeout: 20,
    });
  });
});
