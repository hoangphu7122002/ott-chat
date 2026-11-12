import { describe, expect, it, vi, afterEach } from 'vitest';
import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import { createHttpExecutor } from '@ai/adapters/outbound/openai/executor.js';

function parseIdPayload(raw: unknown): Result<{ id: string }, AppError> {
  if (
    typeof raw === 'object' &&
    raw !== null &&
    !Array.isArray(raw) &&
    'id' in raw &&
    typeof raw.id === 'string'
  ) {
    return ok({ id: raw.id });
  }
  return err(unavailable('Malformed test payload'));
}

describe('createHttpExecutor', () => {
  const secretKey = ['sk', 'proj', 'x'.repeat(24)].join('-');
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('performs successful post request', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'mod-1', results: [] }),
    });

    const executor = createHttpExecutor({
      apiKey: secretKey,
      baseUrl: 'https://mock.api',
      timeoutMs: 1000,
    });

    const res = await executor.post<{ id: string }>({
      endpoint: '/moderations',
      body: { input: 'hello' },
      parse: parseIdPayload,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.id).toBe('mod-1');
    }
  });

  it('retries on retryable 503 and succeeds on 2nd attempt', async () => {
    let attempts = 0;
    globalThis.fetch = vi.fn().mockImplementation(() => {
      attempts++;
      if (attempts === 1) {
        return Promise.resolve({
          ok: false,
          status: 503,
          text: async () => 'Service Unavailable',
          headers: new Headers(),
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ id: 'ok-attempt-2' }),
      });
    });

    const executor = createHttpExecutor({
      apiKey: secretKey,
      baseUrl: 'https://mock.api',
      timeoutMs: 1000,
      maxRetries: 2,
      maxRetryWaitMs: 10,
    });

    const res = await executor.post<{ id: string }>({
      endpoint: '/test',
      body: {},
      parse: parseIdPayload,
    });

    expect(res.ok).toBe(true);
    expect(attempts).toBe(2);
  });

  it('does not retry non-retryable 401 error and redacts key', async () => {
    let attempts = 0;
    globalThis.fetch = vi.fn().mockImplementation(() => {
      attempts++;
      return Promise.resolve({
        ok: false,
        status: 401,
        text: async () => `Invalid API key: ${secretKey}`,
        headers: new Headers(),
      });
    });

    const executor = createHttpExecutor({
      apiKey: secretKey,
      baseUrl: 'https://mock.api',
      timeoutMs: 1000,
      maxRetries: 2,
    });

    const res = await executor.post({
      endpoint: '/test',
      body: {},
      parse: parseIdPayload,
    });

    expect(res.ok).toBe(false);
    expect(attempts).toBe(1); // No retry on 401
    if (!res.ok) {
      expect(res.error.message).not.toContain(secretKey);
      expect(res.error.message).toContain('[REDACTED]');
    }
  });

  it('fails closed with UNAVAILABLE and makes zero fetch calls when apiKey is empty', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;

    const staticEmpty = createHttpExecutor({ apiKey: '   ', baseUrl: 'https://mock.api' });
    const asyncEmpty = createHttpExecutor({
      apiKey: async () => '',
      baseUrl: 'https://mock.api',
    });

    const r1 = await staticEmpty.post({
      endpoint: '/chat/completions',
      body: {},
      parse: parseIdPayload,
    });
    const r2 = await asyncEmpty.post({
      endpoint: '/chat/completions',
      body: {},
      parse: parseIdPayload,
    });

    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    if (!r1.ok) expect(r1.error.code).toBe('UNAVAILABLE');
    if (!r2.ok) expect(r2.error.code).toBe('UNAVAILABLE');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fails closed with UNAVAILABLE without retrying when HTTP 200 payload fails parse', async () => {
    let attempts = 0;
    globalThis.fetch = vi.fn().mockImplementation(() => {
      attempts++;
      return Promise.resolve({
        ok: true,
        json: async () => ({ unexpected: true }),
      });
    });

    const executor = createHttpExecutor({
      apiKey: secretKey,
      baseUrl: 'https://mock.api',
      timeoutMs: 1000,
      maxRetries: 2,
      maxRetryWaitMs: 10,
    });

    const res = await executor.post({
      endpoint: '/chat/completions',
      body: {},
      parse: parseIdPayload,
    });

    expect(res.ok).toBe(false);
    expect(attempts).toBe(1);
    if (!res.ok) {
      expect(res.error.code).toBe('UNAVAILABLE');
    }
  });

  it('fails closed with UNAVAILABLE without retrying when HTTP 200 body is invalid JSON', async () => {
    let attempts = 0;
    globalThis.fetch = vi.fn().mockImplementation(() => {
      attempts++;
      return Promise.resolve({
        ok: true,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      });
    });

    const executor = createHttpExecutor({
      apiKey: secretKey,
      baseUrl: 'https://mock.api',
      timeoutMs: 1000,
      maxRetries: 2,
      maxRetryWaitMs: 10,
    });

    const res = await executor.post({
      endpoint: '/chat/completions',
      body: {},
      parse: parseIdPayload,
    });

    expect(res.ok).toBe(false);
    expect(attempts).toBe(1);
    if (!res.ok) {
      expect(res.error.code).toBe('UNAVAILABLE');
    }
  });
});
