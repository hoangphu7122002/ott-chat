import { describe, expect, it } from 'vitest';
import { appError, err, ErrorCode, fixedClock, ok, rateLimited } from '@ott/kernel';
import { SERVICE_TOKEN_HEADER } from '@ott/platform/http';
import { AI_PRIVACY_NOTICE_VERSION } from '@ai/contract/api/ai.js';
import { createHandler } from '@ai/entrypoints/http/main.js';
import type { AiDeps } from '@ai/adapters/inbound/http/types.js';
import {
  FakeConsentStore,
  FakeEmbeddingProvider,
  FakeFeatureFlagReader,
  FakeModerationProvider,
  FakeResultCacheStore,
  FakeTextProvider,
  FakeTranscriptionProvider,
  FakeUsageStore,
} from '@ai/tests/unit/fakes.js';

function makeDeps(overrides?: Partial<AiDeps>): AiDeps {
  return {
    featureFlags: new FakeFeatureFlagReader(),
    consentStore: new FakeConsentStore(),
    usageStore: new FakeUsageStore(),
    resultCache: new FakeResultCacheStore(),
    moderationProvider: new FakeModerationProvider(),
    textProvider: new FakeTextProvider(),
    embeddingProvider: new FakeEmbeddingProvider(),
    transcriptionProvider: new FakeTranscriptionProvider(),
    clock: fixedClock(new Date('2026-11-05T00:00:00Z')),
    newId: () => 'res-http-1',
    verifyAccessToken: async (token: string) =>
      token === 'valid-jwt'
        ? ok({ userId: 'usr-1', email: 'usr1@example.com' })
        : err(appError(ErrorCode.Unauthorised, 'invalid token')),
    serviceToken: { headerName: SERVICE_TOKEN_HEADER, token: 'secret-svc-token' },
    ...overrides,
  };
}

describe('AI HTTP Inbound Adapter & Entrypoint', () => {
  it('POST /api/v1/ai/moderate rejects missing or invalid service token', async () => {
    const handler = createHandler(makeDeps());

    const res = await handler({
      rawPath: '/api/v1/ai/moderate',
      headers: { 'x-ott-service-token': 'wrong-token' },
      requestContext: { http: { method: 'POST' } },
      body: JSON.stringify({
        content: 'hello',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-1',
      }),
    });

    expect(res.statusCode).toBe(403);
  });

  it('POST /api/v1/ai/moderate succeeds with valid service token', async () => {
    const handler = createHandler(makeDeps());

    const res = await handler({
      rawPath: '/api/v1/ai/moderate',
      headers: { 'x-ott-service-token': 'secret-svc-token' },
      requestContext: { http: { method: 'POST' } },
      body: JSON.stringify({
        content: 'hello',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-1',
      }),
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body ?? '{}') as { flagged: boolean; provider: string };
    expect(body.flagged).toBe(false);
    expect(body.provider).toBe('openai');
  });

  it('POST /api/v1/ai/generate returns 429 with retry-after header when rate limited', async () => {
    const usageStore = new FakeUsageStore();
    usageStore.setReserveResult(err(rateLimited('Daily cap exceeded', 3600)));
    const consentStore = new FakeConsentStore();
    await consentStore.recordConsent({
      userId: 'usr-1',
      feature: 'smart_reply',
      provider: 'openai',
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-05T00:00:00Z'),
    });

    const handler = createHandler(makeDeps({ usageStore, consentStore }));

    const res = await handler({
      rawPath: '/api/v1/ai/generate',
      headers: { 'x-ott-service-token': 'secret-svc-token' },
      requestContext: { http: { method: 'POST' } },
      body: JSON.stringify({
        feature: 'smart_reply',
        prompt: 'reply to hi',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-gen-1',
      }),
    });

    expect(res.statusCode).toBe(429);
    expect(res.headers?.['retry-after']).toBe('3600');
  });

  it('POST /api/v1/ai/consent and GET /api/v1/ai/consent record and check user consent via Bearer JWT', async () => {
    const deps = makeDeps();
    const handler = createHandler(deps);

    const postRes = await handler({
      rawPath: '/api/v1/ai/consent',
      headers: { authorization: 'Bearer valid-jwt' },
      requestContext: { http: { method: 'POST' } },
      body: JSON.stringify({
        feature: 'smart_reply',
        provider: 'openai',
        noticeVersion: AI_PRIVACY_NOTICE_VERSION,
        consented: true,
      }),
    });

    expect(postRes.statusCode).toBe(200);

    const getRes = await handler({
      rawPath: '/api/v1/ai/consent',
      headers: { authorization: 'Bearer valid-jwt' },
      queryStringParameters: { feature: 'smart_reply', provider: 'openai' },
      requestContext: { http: { method: 'GET' } },
    });

    expect(getRes.statusCode).toBe(200);
    const body = JSON.parse(getRes.body ?? '{}') as { hasConsent: boolean };
    expect(body.hasConsent).toBe(true);
  });

  it('GET /api/v1/ai/status rejects missing JWT with 401 and returns feature flags + consent on 200', async () => {
    const featureFlags = new FakeFeatureFlagReader();
    featureFlags.setFeature('translate', true);
    featureFlags.setFeature('summarize', false);

    const consentStore = new FakeConsentStore();
    await consentStore.recordConsent({
      userId: 'usr-1',
      feature: 'translate',
      provider: 'openai',
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-10T00:00:00Z'),
    });

    const handler = createHandler(makeDeps({ featureFlags, consentStore }));

    const unauthRes = await handler({
      rawPath: '/api/v1/ai/status',
      headers: {},
      requestContext: { http: { method: 'GET' } },
    });
    expect(unauthRes.statusCode).toBe(401);

    const okRes = await handler({
      rawPath: '/api/v1/ai/status',
      headers: { authorization: 'Bearer valid-jwt' },
      requestContext: { http: { method: 'GET' } },
    });
    expect(okRes.statusCode).toBe(200);
    expect(JSON.parse(okRes.body ?? '{}')).toEqual({
      translate: { enabled: true, hasConsent: true },
      summarize: { enabled: false, hasConsent: false },
      smartReply: { enabled: true, hasConsent: false },
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
    });
  });

  it('POST /api/v1/ai/embed accepts string or non-empty string[] and rejects invalid input arrays with 400', async () => {
    const consentStore = new FakeConsentStore();
    await consentStore.recordConsent({
      userId: 'usr-1',
      feature: 'embedding',
      provider: 'openai',
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
      consentedAt: new Date('2026-11-10T00:00:00Z'),
    });
    const handler = createHandler(makeDeps({ consentStore }));

    const okString = await handler({
      rawPath: '/api/v1/ai/embed',
      headers: { 'x-ott-service-token': 'secret-svc-token' },
      requestContext: { http: { method: 'POST' } },
      body: JSON.stringify({
        input: 'hello world',
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-emb-str',
      }),
    });
    expect(okString.statusCode).toBe(200);

    const okArray = await handler({
      rawPath: '/api/v1/ai/embed',
      headers: { 'x-ott-service-token': 'secret-svc-token' },
      requestContext: { http: { method: 'POST' } },
      body: JSON.stringify({
        input: ['hello', 'world'],
        callerUserId: 'usr-1',
        idempotencyKey: 'idem-emb-arr',
      }),
    });
    expect(okArray.statusCode).toBe(200);

    for (const badInput of ['', [], ['ok', 123], ['ok', '']]) {
      const badRes = await handler({
        rawPath: '/api/v1/ai/embed',
        headers: { 'x-ott-service-token': 'secret-svc-token' },
        requestContext: { http: { method: 'POST' } },
        body: JSON.stringify({
          input: badInput,
          callerUserId: 'usr-1',
          idempotencyKey: 'idem-emb-bad',
        }),
      });
      expect(badRes.statusCode).toBe(400);
    }
  });

  it('POST /api/v1/ai/consent defaults to deps.provider (google) when body omits provider', async () => {
    const deps = makeDeps({ provider: 'google' });
    const handler = createHandler(deps);

    const postRes = await handler({
      rawPath: '/api/v1/ai/consent',
      headers: { authorization: 'Bearer valid-jwt' },
      requestContext: { http: { method: 'POST' } },
      body: JSON.stringify({
        feature: 'translate',
        noticeVersion: AI_PRIVACY_NOTICE_VERSION,
        consented: true,
      }),
    });

    expect(postRes.statusCode).toBe(200);
    const posted = JSON.parse(postRes.body ?? '{}') as { provider: string };
    expect(posted.provider).toBe('google');

    const getRes = await handler({
      rawPath: '/api/v1/ai/consent',
      headers: { authorization: 'Bearer valid-jwt' },
      queryStringParameters: { feature: 'translate' },
      requestContext: { http: { method: 'GET' } },
    });

    expect(getRes.statusCode).toBe(200);
    const checked = JSON.parse(getRes.body ?? '{}') as { hasConsent: boolean };
    expect(checked.hasConsent).toBe(true);
  });
});
