import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@google/genai/web';
import { ErrorCode, ok } from '@ott/kernel';
import {
  createGoogleGenAiExecutor,
  MIN_GEMINI_DEADLINE_MS,
  type GoogleGenAiSdkClient,
} from '@ai/adapters/outbound/google/executor.js';

function makeFakeClient(overrides?: Partial<GoogleGenAiSdkClient['models']>): GoogleGenAiSdkClient {
  return {
    models: {
      generateContent: overrides?.generateContent ?? vi.fn(),
      embedContent: overrides?.embedContent ?? vi.fn(),
    },
  };
}

describe('createGoogleGenAiExecutor', () => {
  // Assembled at runtime so static secret scanners (gitleaks) do not flag test fixtures.
  const fakeGoogleKey = ['AIza', 'Sy', 'A'.repeat(33)].join('');

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fails closed with UNAVAILABLE and skips SDK calls when apiKey is empty', async () => {
    const clientFactory = vi.fn();
    const staticEmpty = createGoogleGenAiExecutor({ apiKey: '   ', clientFactory });
    const asyncEmpty = createGoogleGenAiExecutor({ apiKey: async () => '', clientFactory });

    const r1 = await staticEmpty.execute(async () => ok('never'));
    const r2 = await asyncEmpty.execute(async () => ok('never'));

    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    if (!r1.ok) expect(r1.error.code).toBe(ErrorCode.Unavailable);
    if (!r2.ok) expect(r2.error.code).toBe(ErrorCode.Unavailable);
    expect(clientFactory).not.toHaveBeenCalled();
  });

  it('executes operation with cached SDK client for resolved apiKey', async () => {
    const fakeClient = makeFakeClient();
    const clientFactory = vi.fn(() => fakeClient);
    const executor = createGoogleGenAiExecutor({
      apiKey: async () => fakeGoogleKey,
      timeoutMs: 5_000,
      clientFactory,
    });

    const r1 = await executor.execute(async (client) => {
      expect(client).toBe(fakeClient);
      return ok('first');
    });
    const r2 = await executor.execute(async () => ok('second'));

    expect(r1).toEqual(ok('first'));
    expect(r2).toEqual(ok('second'));
    expect(clientFactory).toHaveBeenCalledTimes(1);
    expect(clientFactory).toHaveBeenCalledWith(fakeGoogleKey, 5_000);
  });

  it('gives the SDK a default deadline Gemini accepts (>= 10s)', async () => {
    const clientFactory = vi.fn(() => makeFakeClient());
    const executor = createGoogleGenAiExecutor({ apiKey: fakeGoogleKey, clientFactory });

    await executor.execute(async () => ok('x'));

    const deadline = (clientFactory.mock.calls[0] as unknown as [string, number])[1];
    expect(deadline).toBeGreaterThanOrEqual(MIN_GEMINI_DEADLINE_MS);
  });

  it('does not retry a call that timed out, so a second deadline cannot outlast the caller', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), {
      name: 'TimeoutError',
    });
    const operation = vi.fn(async () => {
      throw timeout;
    });
    const executor = createGoogleGenAiExecutor({
      apiKey: fakeGoogleKey,
      clientFactory: () => makeFakeClient(),
      maxRetries: 1,
    });

    const res = await executor.execute(operation);

    expect(operation).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.Unavailable);
      expect(res.error.message).toContain('timed out');
    }
  });

  it('retries on 429 RateLimited and 503 ServerUnavailable within maxRetryWaitMs cap', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    let attempts = 0;
    const executor = createGoogleGenAiExecutor({
      apiKey: fakeGoogleKey,
      maxRetries: 1,
      maxRetryWaitMs: 1_000,
      clientFactory: () => makeFakeClient(),
    });

    const start = Date.now();
    const pending = executor.execute(async () => {
      attempts++;
      if (attempts === 1) {
        throw new ApiError({ message: 'Transient rate limit', status: 429 });
      }
      return ok('recovered');
    });

    await vi.runAllTimersAsync();
    const res = await pending;
    const elapsed = Date.now() - start;

    expect(res).toEqual(ok('recovered'));
    expect(attempts).toBe(2);
    expect(elapsed).toBeLessThanOrEqual(1_000);

    let unavailableAttempts = 0;
    const pending503 = executor.execute(async () => {
      unavailableAttempts++;
      throw new ApiError({ message: 'Backend overloaded', status: 503 });
    });
    await vi.runAllTimersAsync();
    const res503 = await pending503;

    expect(unavailableAttempts).toBe(2);
    expect(res503.ok).toBe(false);
    if (!res503.ok) {
      expect(res503.error.code).toBe(ErrorCode.Unavailable);
    }
  });

  it('does not retry on 429 RESOURCE_EXHAUSTED quota exhaustion, 400 API_KEY_INVALID, or 401/403/400', async () => {
    const client = makeFakeClient();
    const executor = createGoogleGenAiExecutor({
      apiKey: fakeGoogleKey,
      maxRetries: 2,
      clientFactory: () => client,
    });

    const nonRetryableCases: readonly { status: number; message: string; expectedCode: ErrorCode }[] = [
      {
        status: 429,
        message: 'RESOURCE_EXHAUSTED: Quota exceeded for quota metric',
        expectedCode: ErrorCode.Unavailable,
      },
      {
        status: 400,
        message: 'API_KEY_INVALID: API key not valid. Please pass a valid API key.',
        expectedCode: ErrorCode.Unavailable,
      },
      { status: 401, message: 'Unauthorized', expectedCode: ErrorCode.Unavailable },
      { status: 403, message: 'Forbidden', expectedCode: ErrorCode.Unavailable },
      { status: 400, message: 'Invalid argument', expectedCode: ErrorCode.Invalid },
    ];

    for (const tc of nonRetryableCases) {
      let attempts = 0;
      const res = await executor.execute(async () => {
        attempts++;
        throw new ApiError({ message: tc.message, status: tc.status });
      });

      expect(attempts).toBe(1);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe(tc.expectedCode);
      }
    }
  });

  it('redacts AIza keys, x-goog-api-key headers, and ?key= query params from errors', async () => {
    const executor = createGoogleGenAiExecutor({
      apiKey: fakeGoogleKey,
      maxRetries: 0,
      clientFactory: () => makeFakeClient(),
    });

    const res = await executor.execute(async () => {
      throw new ApiError({
        status: 403,
        message: `Failed calling https://generativelanguage.googleapis.com/v1beta?key=${fakeGoogleKey} with {"x-goog-api-key": "${fakeGoogleKey}"}`,
      });
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.message).not.toContain(fakeGoogleKey);
      expect(res.error.message).toContain('[REDACTED]');
    }
  });
});
