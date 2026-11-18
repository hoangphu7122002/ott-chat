import { describe, expect, it } from 'vitest';
import { createRateLimiter, type Clock } from '@ott/kernel';
import { createPostgresRateLimiter, createRateCounter } from '@ott/platform/postgres';
import { db, sql, testUserId } from './support.js';

/**
 * E06, FR-11.1, D-148 — the counter and the limiter against real Postgres, on the
 * real `chat.rate_counters` the migration creates. With no foreign keys and no
 * CHECK constraints (D-104, D-105) this is the only place the atomic upsert, the
 * window key and the pruning are proven rather than assumed.
 */
const WINDOW_MS = 60_000;
const START = Math.floor(Date.UTC(2026, 0, 1, 0, 0, 0) / WINDOW_MS) * WINDOW_MS;
const rows = async (key: string) =>
  sql<{ hits: number; window_start: Date }[]>`
    select hits, window_start from chat.rate_counters where counter_key = ${key} order by window_start`;

describe('createRateCounter (chat.rate_counters)', () => {
  const counter = createRateCounter(db, 'chat');

  it('counts 1, 2, 3 within a window', async () => {
    const key = `test.count:${testUserId()}`;
    const seen: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const r = await counter.increment(key, START, START + WINDOW_MS + 60_000);
      if (!r.ok) throw new Error(r.error.message);
      seen.push(r.value);
    }
    expect(seen).toEqual([1, 2, 3]);
    expect((await rows(key)).map((r) => r.hits)).toEqual([3]);
  });

  it('is atomic: 25 concurrent increments hand out 1..25 exactly once each', async () => {
    const key = `test.atomic:${testUserId()}`;
    const results = await Promise.all(
      Array.from({ length: 25 }, () => counter.increment(key, START, START + WINDOW_MS + 60_000)),
    );
    const values = results.map((r) => (r.ok ? r.value : -1)).sort((a, b) => a - b);
    expect(values).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
  });

  it('a new window starts again from 1, and the old row is left for pruning', async () => {
    const key = `test.window:${testUserId()}`;
    await counter.increment(key, START, START + WINDOW_MS + 60_000);
    await counter.increment(key, START, START + WINDOW_MS + 60_000);
    const next = await counter.increment(key, START + WINDOW_MS, START + 2 * WINDOW_MS + 60_000);
    expect(next.ok && next.value).toBe(1);
    expect((await rows(key)).map((r) => r.hits)).toEqual([2, 1]);
  });

  it('counts per key', async () => {
    const a = `test.key:${testUserId()}`;
    const b = `test.key:${testUserId()}`;
    await counter.increment(a, START, START + WINDOW_MS + 60_000);
    await counter.increment(a, START, START + WINDOW_MS + 60_000);
    const first = await counter.increment(b, START, START + WINDOW_MS + 60_000);
    expect(first.ok && first.value).toBe(1);
  });

  it('the first hit of a window prunes expired rows; live ones stay', async () => {
    const stale = `test.prune-old:${testUserId()}`;
    const live = `test.prune-live:${testUserId()}`;
    const trigger = `test.prune-trigger:${testUserId()}`;
    // `stale` expired a minute before START; `live` is still inside its window.
    await counter.increment(stale, START - 2 * WINDOW_MS, START - WINDOW_MS);
    await counter.increment(live, START, START + 2 * WINDOW_MS);

    await counter.increment(trigger, START, START + 2 * WINDOW_MS); // hits === 1 → prune

    expect(await rows(stale)).toEqual([]);
    expect((await rows(live)).map((r) => r.hits)).toEqual([1]);
  });

  it('a missing table is a failed Result, not a throw — the limiter then fails open', async () => {
    const broken = createRateCounter(db, 'no_such_schema');
    const r = await broken.increment('k', START, START + WINDOW_MS);
    expect(r.ok).toBe(false);
  });

  it('refuses a schema name that is not a plain identifier', () => {
    expect(() => createRateCounter(db, 'chat; drop table x')).toThrow();
  });
});

describe('the limiter over the real counter', () => {
  const movingClock = (startMs: number): Clock & { set(ms: number): void } => {
    let t = startMs;
    return { now: () => new Date(t), set: (ms) => void (t = ms) };
  };

  it('blocks message N+1 inside the window and recovers when it rolls over', async () => {
    const user = testUserId();
    const clock = movingClock(START + 15_000);
    const limiter = createPostgresRateLimiter({
      db,
      schema: 'chat',
      defaults: { 'chat.send': { limit: 3, windowSec: 60 } },
      clock,
    });

    for (let i = 1; i <= 3; i += 1) expect((await limiter.take('chat.send', user)).ok).toBe(true);
    const fourth = await limiter.take('chat.send', user);
    expect(fourth.ok).toBe(false);
    if (!fourth.ok) {
      expect(fourth.error).toMatchObject({ code: 'RATE_LIMITED', detail: { retryAfterSec: 45 } });
    }

    clock.set(START + WINDOW_MS); // the next window opens
    expect((await limiter.take('chat.send', user)).ok).toBe(true);
  });

  it('RATE_LIMITS in the environment overrides the default, by rule name', async () => {
    const user = testUserId();
    const limiter = createPostgresRateLimiter({
      db,
      schema: 'chat',
      defaults: { 'chat.send': { limit: 300, windowSec: 60 } },
      env: { RATE_LIMITS: '{"chat.send":{"limit":1,"windowSec":60}}' },
      clock: movingClock(START),
    });
    expect((await limiter.take('chat.send', user)).ok).toBe(true);
    expect((await limiter.take('chat.send', user)).ok).toBe(false);
  });

  it('fails open when the counter table is unreachable', async () => {
    const limiter = createRateLimiter({
      counter: createRateCounter(db, 'no_such_schema'),
      clock: movingClock(START),
      rules: { 'chat.send': { limit: 1, windowSec: 60 } },
    });
    const user = testUserId();
    expect((await limiter.take('chat.send', user)).ok).toBe(true);
    expect((await limiter.take('chat.send', user)).ok).toBe(true);
  });
});
