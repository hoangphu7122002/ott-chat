import { describe, expect, it, vi } from 'vitest';
import { ErrorCode } from '@ott/kernel';
import { SERVICE_TOKEN_HEADER } from '@ott/platform/http';
import { createAiHttpClient } from '@chat/adapters/outbound/ai/ai-http-client.js';

describe('createAiHttpClient', () => {
  it('posts to /api/v1/ai/generate with x-ott-service-token and returns text response', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            text: 'Hello',
            inputTokens: 5,
            outputTokens: 2,
            cached: true,
            model: 'gpt-4o-mini',
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
    );

    const client = createAiHttpClient({
      baseUrl: 'https://cdn.example.com/',
      serviceToken: 'svc-secret',
      fetchImpl: fetchMock,
    });

    const res = await client.generate('translate', 'Xin chao', 'user-1', 'idem-1', {
      systemPrompt: 'Translate to English',
      maxTokens: 512,
      temperature: 0.1,
    });

    expect(res).toEqual({
      ok: true,
      value: { text: 'Hello', cached: true, model: 'gpt-4o-mini' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://cdn.example.com/api/v1/ai/generate');
    expect((init?.headers as Record<string, string>)[SERVICE_TOKEN_HEADER]).toBe('svc-secret');
    expect(JSON.parse(String(init?.body))).toEqual({
      feature: 'translate',
      prompt: 'Xin chao',
      callerUserId: 'user-1',
      idempotencyKey: 'idem-1',
      systemPrompt: 'Translate to English',
      maxTokens: 512,
      temperature: 0.1,
    });
  });

  it('preserves 429 RATE_LIMITED detail, 403 FORBIDDEN, and 503 UNAVAILABLE', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 'RATE_LIMITED',
              message: 'User daily AI quota exceeded',
              detail: { retryAfterSec: 1200, resetAt: '2026-11-12T00:00:00.000Z', scope: 'user_daily' },
            },
          }),
          { status: 429 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'User has not consented' } }), {
          status: 403,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Kill switch active' } }), {
          status: 503,
        }),
      );

    const client = createAiHttpClient({
      baseUrl: 'https://cdn.example.com',
      serviceToken: 'svc-secret',
      fetchImpl: fetchMock,
    });

    const r429 = await client.generate('translate', 'p', 'u', 'i1');
    expect(r429.ok).toBe(false);
    if (!r429.ok) {
      expect(r429.error.code).toBe(ErrorCode.RateLimited);
      expect(r429.error.detail).toEqual({
        retryAfterSec: 1200,
        resetAt: '2026-11-12T00:00:00.000Z',
        scope: 'user_daily',
      });
    }

    const r403 = await client.generate('translate', 'p', 'u', 'i2');
    expect(r403.ok).toBe(false);
    if (!r403.ok) expect(r403.error.code).toBe(ErrorCode.Forbidden);

    const r503 = await client.generate('translate', 'p', 'u', 'i3');
    expect(r503.ok).toBe(false);
    if (!r503.ok) expect(r503.error.code).toBe(ErrorCode.Unavailable);
  });

  it('maps fetch rejection / network timeout to UNAVAILABLE', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));
    const client = createAiHttpClient({
      baseUrl: 'https://cdn.example.com',
      serviceToken: 'svc-secret',
      fetchImpl: fetchMock,
    });

    const res = await client.generate('summarize', 'p', 'u', 'i1');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(ErrorCode.Unavailable);
  });
});
