import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createPostgresRateLimiter } from '@ott/platform/postgres';
import { db } from './support.js';

/**
 * E06, FR-11.1, D-148 — identity keeps its own `identity.rate_counters` (a service
 * writes only its own schema, AGENTS rule 6), served by the same platform
 * counter as chat's. This proves the second table exists in the shape the counter
 * expects, and that the friend-request rule counts and refuses against it.
 */
describe('the limiter over identity.rate_counters', () => {
  it('blocks friend request N+1 inside the window, per user', async () => {
    const limiter = createPostgresRateLimiter({
      db,
      schema: 'identity',
      defaults: { 'identity.friendRequest': { limit: 2, windowSec: 3600 } },
    });
    const me = uuidv7();
    const someoneElse = uuidv7();

    expect((await limiter.take('identity.friendRequest', me)).ok).toBe(true);
    expect((await limiter.take('identity.friendRequest', me)).ok).toBe(true);
    const third = await limiter.take('identity.friendRequest', me);
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.error.code).toBe('RATE_LIMITED');

    expect((await limiter.take('identity.friendRequest', someoneElse)).ok).toBe(true);
  });
});
