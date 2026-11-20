import { describe, expect, it } from 'vitest';
import { appError, ErrorCode } from '@kernel/errors.js';
import { err, ok } from '@kernel/result.js';
import type { Clock } from '@kernel/clock.js';
import { createTtlCache } from '@kernel/ttl-cache.js';

const movingClock = (startMs: number): Clock & { advance(ms: number): void } => {
  let t = startMs;
  return { now: () => new Date(t), advance: (ms) => void (t += ms) };
};

describe('createTtlCache', () => {
  it('serves a hit inside the ttl without loading again, and reloads once it has passed', async () => {
    const clock = movingClock(0);
    const cache = createTtlCache<string, number>({ clock, ttlMs: 1000, maxEntries: 10 });
    let loads = 0;
    const load = async () => ok(++loads);

    expect(await cache.get('a', load)).toEqual(ok(1));
    clock.advance(999);
    expect(await cache.get('a', load)).toEqual(ok(1));
    clock.advance(1);
    expect(await cache.get('a', load)).toEqual(ok(2));
    expect(loads).toBe(2);
  });

  it('keeps one entry per key', async () => {
    const cache = createTtlCache<string, string>({ clock: movingClock(0), ttlMs: 1000, maxEntries: 10 });
    expect(await cache.get('a', async () => ok('A'))).toEqual(ok('A'));
    expect(await cache.get('b', async () => ok('B'))).toEqual(ok('B'));
    expect(await cache.get('a', async () => ok('other'))).toEqual(ok('A'));
  });

  it('does not cache a failure', async () => {
    const cache = createTtlCache<string, number>({ clock: movingClock(0), ttlMs: 1000, maxEntries: 10 });
    const failure = err(appError(ErrorCode.Internal, 'down'));
    expect((await cache.get('a', async () => failure)).ok).toBe(false);
    expect(await cache.get('a', async () => ok(7))).toEqual(ok(7));
  });

  it('shares one load between callers that arrive while it runs', async () => {
    const cache = createTtlCache<string, number>({ clock: movingClock(0), ttlMs: 1000, maxEntries: 10 });
    let loads = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const load = async () => {
      loads += 1;
      await gate;
      return ok(42);
    };
    const first = cache.get('a', load);
    const second = cache.get('a', load);
    release();
    expect(await first).toEqual(ok(42));
    expect(await second).toEqual(ok(42));
    expect(loads).toBe(1);
  });

  it('is bounded: past maxEntries the oldest entry is dropped', async () => {
    const cache = createTtlCache<string, number>({ clock: movingClock(0), ttlMs: 1000, maxEntries: 2 });
    let loads = 0;
    const load = async () => ok(++loads);
    await cache.get('a', load);
    await cache.get('b', load);
    await cache.get('c', load); // evicts a
    expect(loads).toBe(3);
    await cache.get('b', load);
    await cache.get('c', load);
    expect(loads).toBe(3); // b and c still held
    await cache.get('a', load);
    expect(loads).toBe(4); // a was evicted
  });
});
