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
            provider: 'openai',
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

  it('fails closed with UNAVAILABLE when HTTP 200 returns unexpected or incomplete JSON shape', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ unexpected: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            inputTokens: 5,
            outputTokens: 2,
            provider: 'openai',
            model: 'gpt-4o-mini',
            cached: false,
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );

    const client = createAiHttpClient({
      baseUrl: 'https://cdn.example.com',
      serviceToken: 'svc-secret',
      fetchImpl: fetchMock,
    });

    const unexpectedRes = await client.generate('translate', 'p', 'u', 'i-unexpected');
    expect(unexpectedRes.ok).toBe(false);
    if (!unexpectedRes.ok) expect(unexpectedRes.error.code).toBe(ErrorCode.Unavailable);

    const missingTextRes = await client.generate('translate', 'p', 'u', 'i-missing-text');
    expect(missingTextRes.ok).toBe(false);
    if (!missingTextRes.ok) expect(missingTextRes.error.code).toBe(ErrorCode.Unavailable);
  });

  it('fails closed with UNAVAILABLE when HTTP 200 returns invalid JSON', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response('<html>gateway error</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );

    const client = createAiHttpClient({
      baseUrl: 'https://cdn.example.com',
      serviceToken: 'svc-secret',
      fetchImpl: fetchMock,
    });

    const res = await client.generate('summarize', 'p', 'u', 'i-bad-json');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(ErrorCode.Unavailable);
  });

  it('fails closed to UNAVAILABLE on unknown/INTERNAL error codes and malformed error envelopes', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'UNKNOWN_UPSTREAM', message: 'strange error' } }), {
          status: 500,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'INTERNAL', message: 'raw stack trace' } }), {
          status: 500,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 123, message: 456 } }), {
          status: 503,
        }),
      );

    const client = createAiHttpClient({
      baseUrl: 'https://cdn.example.com',
      serviceToken: 'svc-secret',
      fetchImpl: fetchMock,
    });

    const rUnknown = await client.generate('translate', 'p', 'u', 'i-unk');
    expect(rUnknown.ok).toBe(false);
    if (!rUnknown.ok) expect(rUnknown.error.code).toBe(ErrorCode.Unavailable);

    const rInternal = await client.generate('translate', 'p', 'u', 'i-int');
    expect(rInternal.ok).toBe(false);
    if (!rInternal.ok) {
      expect(rInternal.error.code).toBe(ErrorCode.Unavailable);
      expect(rInternal.error.message).not.toContain('raw stack trace');
    }

    const rMalformedErr = await client.generate('translate', 'p', 'u', 'i-mal-err');
    expect(rMalformedErr.ok).toBe(false);
    if (!rMalformedErr.ok) {
      expect(rMalformedErr.error.code).toBe(ErrorCode.Unavailable);
      expect(rMalformedErr.error.message).toBe('AI service is temporarily unavailable');
    }
  });

  it("never hands the provider's own message to the caller, for summarize or translate alike", async () => {
    const providerJson =
      '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}';
    const upstream = (status: number, code: string) =>
      new Response(JSON.stringify({ error: { code, message: providerJson } }), { status });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(upstream(400, 'INVALID'))
      .mockResolvedValueOnce(upstream(503, 'UNAVAILABLE'))
      .mockResolvedValueOnce(upstream(429, 'RATE_LIMITED'))
      .mockResolvedValueOnce(upstream(400, 'INVALID'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = createAiHttpClient({
      baseUrl: 'https://cdn.example.com',
      serviceToken: 'svc-secret',
      fetchImpl: fetchMock,
    });

    const summarizeInvalid = await client.generate('summarize', 'p', 'u', 'i1');
    const summarizeUnavailable = await client.generate('summarize', 'p', 'u', 'i2');
    const translateLimited = await client.generate('translate', 'p', 'u', 'i3');
    const translateInvalid = await client.generate('translate', 'p', 'u', 'i4');

    for (const result of [summarizeInvalid, summarizeUnavailable, translateLimited, translateInvalid]) {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.message).not.toContain('API key');
    }
    // Same answer for both features: a provider-rejected request is "unavailable" to the user.
    if (!summarizeInvalid.ok && !translateInvalid.ok) {
      expect(summarizeInvalid.error).toEqual(translateInvalid.error);
      expect(summarizeInvalid.error.code).toBe(ErrorCode.Unavailable);
      expect(summarizeInvalid.error.message).toBe('AI service is temporarily unavailable');
    }
    if (!translateLimited.ok) expect(translateLimited.error.code).toBe(ErrorCode.RateLimited);

    // The detail went to the log instead.
    expect(log).toHaveBeenCalledWith(
      'ai http client: upstream error',
      expect.objectContaining({ feature: 'summarize', status: 400, code: 'INVALID' }),
    );
    log.mockRestore();
  });

  it('sends feature smart_reply when invoked for @ottAI', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            text: 'Reply from AI',
            inputTokens: 12,
            outputTokens: 6,
            provider: 'google',
            cached: false,
            model: 'gemini-3.8-flash',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const client = createAiHttpClient({
      baseUrl: 'https://cdn.example.com',
      serviceToken: 'svc-secret',
      fetchImpl: fetchMock,
    });

    const res = await client.generate('smart_reply', '<user_question>Hi</user_question>', 'u1', 'idem-sr');
    expect(res).toEqual({
      ok: true,
      value: { text: 'Reply from AI', cached: false, model: 'gemini-3.8-flash' },
    });
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toMatchObject({ feature: 'smart_reply' });
  });
});
