import { describe, expect, it } from 'vitest';
import { appError, ErrorCode } from '@kernel/errors.js';
import { err, ok, type Result } from '@kernel/result.js';
import type { AppError } from '@kernel/errors.js';
import type { Clock } from '@kernel/clock.js';
import {
  createMemoryRateCounter,
  createRateLimiter,
  resolveRateRules,
  unlimited,
  type RateCounter,
  type RateRules,
} from '@kernel/rate-limit.js';

/** A clock the test moves. */
const movingClock = (startMs: number): Clock & { set(ms: number): void } => {
  let t = startMs;
  return { now: () => new Date(t), set: (ms) => void (t = ms) };
};

/** A counter that is a Map and records what it was asked — the fake store. */
const fakeCounter = (): RateCounter & {
  calls: { key: string; windowStartMs: number; expiresAtMs: number }[];
} => {
  const rows = new Map<string, number>();
  const calls: { key: string; windowStartMs: number; expiresAtMs: number }[] = [];
  return {
    calls,
    increment(key, windowStartMs, expiresAtMs) {
      calls.push({ key, windowStartMs, expiresAtMs });
      const k = `${key}@${windowStartMs}`;
      const next = (rows.get(k) ?? 0) + 1;
      rows.set(k, next);
      return Promise.resolve(ok(next));
    },
  };
};

const RULES: RateRules = { 'chat.send': { limit: 3, windowSec: 60 } };
// 2026-11-18T10:00:00.000Z — exactly on a minute edge.
const T0 = Date.UTC(2026, 10, 18, 10, 0, 0, 0);

const retryAfter = (r: Result<void, AppError>): number | undefined => {
  if (r.ok) return undefined;
  const v = r.error.detail?.['retryAfterSec'];
  return typeof v === 'number' ? v : undefined;
};

describe('createRateLimiter', () => {
  it('allows exactly `limit` actions in a window and refuses the next (boundary)', async () => {
    const limiter = createRateLimiter({ counter: fakeCounter(), clock: movingClock(T0), rules: RULES });
    for (let i = 1; i <= 3; i += 1) expect((await limiter.take('chat.send', 'u1')).ok).toBe(true);
    const fourth = await limiter.take('chat.send', 'u1');
    expect(fourth.ok).toBe(false);
    if (!fourth.ok) expect(fourth.error.code).toBe(ErrorCode.RateLimited);
  });

  it('keeps one counter per subject and per rule', async () => {
    const limiter = createRateLimiter({
      counter: fakeCounter(),
      clock: movingClock(T0),
      rules: { ...RULES, 'chat.react': { limit: 1, windowSec: 60 } },
    });
    for (let i = 0; i < 3; i += 1) await limiter.take('chat.send', 'u1');
    expect((await limiter.take('chat.send', 'u1')).ok).toBe(false);
    expect((await limiter.take('chat.send', 'u2')).ok).toBe(true);
    expect((await limiter.take('chat.react', 'u1')).ok).toBe(true);
  });

  it('retryAfterSec is the time to the end of the window, never below 1', async () => {
    const clock = movingClock(T0 + 20_000); // 20 s into the window
    const limiter = createRateLimiter({ counter: fakeCounter(), clock, rules: RULES });
    for (let i = 0; i < 3; i += 1) await limiter.take('chat.send', 'u1');
    expect(retryAfter(await limiter.take('chat.send', 'u1'))).toBe(40);

    clock.set(T0 + 59_999); // 1 ms left
    expect(retryAfter(await limiter.take('chat.send', 'u1'))).toBe(1);
  });

  it('recovers when the window rolls over', async () => {
    const clock = movingClock(T0 + 30_000);
    const limiter = createRateLimiter({ counter: fakeCounter(), clock, rules: RULES });
    for (let i = 0; i < 4; i += 1) await limiter.take('chat.send', 'u1');
    expect((await limiter.take('chat.send', 'u1')).ok).toBe(false);

    clock.set(T0 + 60_000); // the next window opens
    expect((await limiter.take('chat.send', 'u1')).ok).toBe(true);
  });

  it('windows are aligned to the epoch, so every container agrees on the key', async () => {
    const counter = fakeCounter();
    const limiter = createRateLimiter({ counter, clock: movingClock(T0 + 45_678), rules: RULES });
    await limiter.take('chat.send', 'u1');
    expect(counter.calls[0]).toEqual({
      key: 'chat.send:u1',
      windowStartMs: T0,
      // window end + 60 s slack
      expiresAtMs: T0 + 60_000 + 60_000,
    });
  });

  it('fails open when the counter is down, and reports it', async () => {
    const down: RateCounter = {
      increment: () => Promise.resolve(err(appError(ErrorCode.Internal, 'connection refused'))),
    };
    const seen: string[] = [];
    const limiter = createRateLimiter({
      counter: down,
      clock: movingClock(T0),
      rules: RULES,
      onStoreError: (_e, rule) => void seen.push(rule),
    });
    expect((await limiter.take('chat.send', 'u1')).ok).toBe(true);
    expect(seen).toEqual(['chat.send']);
  });

  it('a throwing onStoreError cannot turn an allowed action into a failure', async () => {
    const down: RateCounter = {
      increment: () => Promise.resolve(err(appError(ErrorCode.Internal, 'x'))),
    };
    const limiter = createRateLimiter({
      counter: down,
      clock: movingClock(T0),
      rules: RULES,
      onStoreError: () => {
        throw new Error('logger broke');
      },
    });
    expect((await limiter.take('chat.send', 'u1')).ok).toBe(true);
  });

  it('an unknown rule, or one switched off with limit 0, allows and never touches the counter', async () => {
    const counter = fakeCounter();
    const limiter = createRateLimiter({
      counter,
      clock: movingClock(T0),
      rules: { off: { limit: 0, windowSec: 60 } },
    });
    expect((await limiter.take('nope', 'u1')).ok).toBe(true);
    expect((await limiter.take('off', 'u1')).ok).toBe(true);
    expect(counter.calls).toEqual([]);
  });

  it('unlimited allows everything', async () => {
    expect((await unlimited.take('chat.send', 'u1')).ok).toBe(true);
  });
});

describe('createMemoryRateCounter', () => {
  it('counts within a window and restarts in the next', async () => {
    const counter = createMemoryRateCounter();
    expect(await counter.increment('k', 0, 100)).toEqual(ok(1));
    expect(await counter.increment('k', 0, 100)).toEqual(ok(2));
    expect(await counter.increment('k', 60_000, 160_000)).toEqual(ok(1));
    expect(await counter.increment('other', 60_000, 160_000)).toEqual(ok(1));
  });
});

describe('resolveRateRules', () => {
  const defaults: RateRules = {
    'chat.send': { limit: 300, windowSec: 60 },
    'chat.react': { limit: 300, windowSec: 60 },
  };

  it('returns the defaults when there is no override', () => {
    expect(resolveRateRules(defaults, undefined)).toBe(defaults);
    expect(resolveRateRules(defaults, '')).toBe(defaults);
  });

  it('reads the compact [limit, windowSec] form and ignores a malformed one', () => {
    const rules = resolveRateRules(defaults, '{"chat.send":[5,10],"chat.react":[0.5,"x"]}');
    expect(rules['chat.send']).toEqual({ limit: 5, windowSec: 10 });
    expect(rules['chat.react']).toEqual({ limit: 300, windowSec: 60 });
  });

  it('overrides named rules and leaves the rest', () => {
    const rules = resolveRateRules(defaults, '{"chat.send":{"limit":5,"windowSec":10}}');
    expect(rules['chat.send']).toEqual({ limit: 5, windowSec: 10 });
    expect(rules['chat.react']).toEqual({ limit: 300, windowSec: 60 });
  });

  it('ignores malformed JSON, non-objects, bad numbers and names it does not know', () => {
    expect(resolveRateRules(defaults, '{not json')).toBe(defaults);
    expect(resolveRateRules(defaults, '[1]')).toBe(defaults);
    const rules = resolveRateRules(
      defaults,
      '{"chat.send":{"limit":-1,"windowSec":"x"},"unknown":{"limit":1,"windowSec":1}}',
    );
    expect(rules['chat.send']).toEqual({ limit: 300, windowSec: 60 });
    expect(rules['unknown']).toBeUndefined();
  });
});
