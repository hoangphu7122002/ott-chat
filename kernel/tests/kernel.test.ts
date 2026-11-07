import { describe, expect, it } from 'vitest';
import { err, isErr, isOk, map, ok, unwrapOr } from '@kernel/result.js';
import { ErrorCode, forbidden, notFound, rateLimited, unavailable } from '@kernel/errors.js';
import { uuidv7, uuidv7Time } from '@kernel/id.js';
import { fixedClock } from '@kernel/clock.js';

describe('Result', () => {
  it('carries a value on success and an error on failure', () => {
    expect(isOk(ok(1))).toBe(true);
    expect(isErr(err('boom'))).toBe(true);
  });

  it('maps over a success and leaves a failure untouched', () => {
    expect(map(ok(2), (n) => n * 3)).toEqual(ok(6));
    expect(map(err('boom'), (n: number) => n * 3)).toEqual(err('boom'));
  });

  it('falls back only on failure', () => {
    expect(unwrapOr(ok(1), 9)).toBe(1);
    expect(unwrapOr(err('boom'), 9)).toBe(9);
  });
});

describe('AppError', () => {
  it('carries a code a boundary can map to a transport status', () => {
    expect(notFound('conversation').code).toBe(ErrorCode.NotFound);
    expect(forbidden('not a member').message).toBe('not a member');
    expect(rateLimited('too fast', 5)).toEqual({
      code: ErrorCode.RateLimited,
      message: 'too fast',
      detail: { retryAfterSec: 5 },
    });
    expect(unavailable('service down')).toEqual({
      code: ErrorCode.Unavailable,
      message: 'service down',
    });
  });
});

describe('uuidv7', () => {
  it('has version 7 and the RFC 4122 variant', () => {
    const id = uuidv7();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('embeds the timestamp it was generated at', () => {
    const at = 1_789_989_735_000;
    expect(uuidv7Time(uuidv7(at))).toBe(at);
  });

  it('sorts lexicographically in generation order — this is why seq is not the only ordering we get free', () => {
    const early = uuidv7(1_000_000_000_000);
    const late = uuidv7(2_000_000_000_000);
    expect([late, early].sort()).toEqual([early, late]);
  });

  it('does not repeat', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => uuidv7()));
    expect(ids.size).toBe(1000);
  });
});

describe('Clock', () => {
  it('can be frozen so a use case is testable without waiting', () => {
    const at = new Date('2026-09-21T00:00:00.000Z');
    expect(fixedClock(at).now()).toEqual(at);
  });
});
