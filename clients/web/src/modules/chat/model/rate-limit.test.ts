import { describe, expect, it } from 'vitest';
import type { ApiError, ApiResult } from '@web/api';
import {
  DEFAULT_RATE_LIMIT_WAIT_MS,
  MAX_RATE_LIMIT_ATTEMPTS,
  MAX_RATE_LIMIT_WAIT_MS,
  MIN_RATE_LIMIT_WAIT_MS,
  rateLimitWaitMs,
  sendRespectingRateLimit,
} from './rate-limit';
import { describeSendFailure } from './send-failure';

const limited = (retryAfterSec?: number): ApiError => ({
  code: 'RATE_LIMITED',
  message: 'too many requests',
  status: 429,
  ...(retryAfterSec === undefined ? {} : { detail: { retryAfterSec } }),
});
const refused: ApiError = { code: 'FORBIDDEN', message: 'banned term', status: 403 };
const down: ApiError = { code: 'NETWORK', message: 'Could not reach the server.', clientText: 'network' };

const fail = <T>(error: ApiError): ApiResult<T> => ({ ok: false, error });
const succeed = <T>(value: T): ApiResult<T> => ({ ok: true, value });

describe('rateLimitWaitMs', () => {
  it('is null for anything that is not a 429, so other failures keep their own handling', () => {
    expect(rateLimitWaitMs(refused, 1)).toBeNull();
    expect(rateLimitWaitMs(down, 1)).toBeNull();
    expect(rateLimitWaitMs({ code: 'INTERNAL', message: 'x', status: 500 }, 1)).toBeNull();
  });

  it('waits what the server asked, in ms', () => {
    expect(rateLimitWaitMs(limited(12), 1)).toBe(12_000);
  });

  it('never less than a second, never more than a minute', () => {
    expect(rateLimitWaitMs(limited(0), 1)).toBe(MIN_RATE_LIMIT_WAIT_MS);
    expect(rateLimitWaitMs(limited(3_600), 1)).toBe(MAX_RATE_LIMIT_WAIT_MS);
  });

  it("backs off when the 429 names no wait (API Gateway's own throttle)", () => {
    expect(rateLimitWaitMs(limited(), 1)).toBe(DEFAULT_RATE_LIMIT_WAIT_MS);
    expect(rateLimitWaitMs(limited(), 2)).toBe(DEFAULT_RATE_LIMIT_WAIT_MS * 2);
    expect(rateLimitWaitMs(limited(), 3)).toBe(DEFAULT_RATE_LIMIT_WAIT_MS * 4);
    expect(rateLimitWaitMs(limited(), 30)).toBe(MAX_RATE_LIMIT_WAIT_MS);
  });
});

describe('sendRespectingRateLimit — the 429 path never loses the message', () => {
  const harness = () => {
    const slept: number[] = [];
    const retrying: Array<[number, number]> = [];
    return {
      slept,
      retrying,
      hooks: {
        sleep: (ms: number) => {
          slept.push(ms);
          return Promise.resolve();
        },
        onRetrying: (waitMs: number, attempt: number) => void retrying.push([waitMs, attempt]),
      },
    };
  };

  it('a first-try success never waits or reports', async () => {
    const { slept, retrying, hooks } = harness();
    const result = await sendRespectingRateLimit(() => Promise.resolve(succeed('sent')), hooks);
    expect(result).toEqual({ ok: true, value: 'sent' });
    expect(slept).toEqual([]);
    expect(retrying).toEqual([]);
  });

  it('waits Retry-After, sends again, and delivers — the same request each time', async () => {
    const { slept, retrying, hooks } = harness();
    const answers = [fail<string>(limited(5)), fail<string>(limited(2)), succeed('sent')];
    let calls = 0;
    const result = await sendRespectingRateLimit(
      () => Promise.resolve(answers[calls++] as ApiResult<string>),
      hooks,
    );

    expect(result).toEqual({ ok: true, value: 'sent' });
    expect(calls).toBe(3);
    expect(slept).toEqual([5_000, 2_000]);
    expect(retrying).toEqual([
      [5_000, 1],
      [2_000, 2],
    ]);
  });

  it('gives up after the attempt budget and hands back the 429, so the bubble becomes a tap-to-retry failure', async () => {
    const { slept, hooks } = harness();
    let calls = 0;
    const result = await sendRespectingRateLimit(() => {
      calls += 1;
      return Promise.resolve(fail<string>(limited(1)));
    }, hooks);

    expect(calls).toBe(MAX_RATE_LIMIT_ATTEMPTS);
    expect(slept).toHaveLength(MAX_RATE_LIMIT_ATTEMPTS - 1);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(429);
      // retryable, and says so in our words, in both languages (catalogue parity is tested elsewhere)
      expect(describeSendFailure(result.error)).toEqual({
        reason: { key: 'send.rateLimited' },
        retryable: true,
      });
    }
  });

  it('a refusal that is not a 429 is returned at once, not retried', async () => {
    const { slept, hooks } = harness();
    let calls = 0;
    const result = await sendRespectingRateLimit(() => {
      calls += 1;
      return Promise.resolve(fail<string>(refused));
    }, hooks);
    expect(calls).toBe(1);
    expect(slept).toEqual([]);
    expect(result.ok).toBe(false);
  });

  it('a network failure is not this loop’s business either', async () => {
    const { hooks } = harness();
    let calls = 0;
    await sendRespectingRateLimit(() => {
      calls += 1;
      return Promise.resolve(fail<string>(down));
    }, hooks);
    expect(calls).toBe(1);
  });

  it('a 429 followed by a hard refusal stops on the refusal', async () => {
    const { slept, hooks } = harness();
    const answers = [fail<string>(limited(1)), fail<string>(refused)];
    let calls = 0;
    const result = await sendRespectingRateLimit(
      () => Promise.resolve(answers[calls++] as ApiResult<string>),
      hooks,
    );
    expect(calls).toBe(2);
    expect(slept).toEqual([1_000]);
    expect(!result.ok && result.error.status).toBe(403);
  });
});
