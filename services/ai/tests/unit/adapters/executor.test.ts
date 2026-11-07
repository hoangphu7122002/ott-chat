import { describe, expect, it, vi, afterEach } from 'vitest';
import { createHttpExecutor } from '@ai/adapters/outbound/openai/executor.js';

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
    });

    expect(res.ok).toBe(false);
    expect(attempts).toBe(1); // No retry on 401
    if (!res.ok) {
      expect(res.error.message).not.toContain(secretKey);
      expect(res.error.message).toContain('[REDACTED]');
    }
  });
});
