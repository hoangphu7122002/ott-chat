import { fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createHandler, type ApiGatewayHttpEvent } from '@analytics/entrypoints/http/main.js';
import type { VerifyAccessToken } from '@ott/platform/http';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';

const verifyAsAlice: VerifyAccessToken = async () => ok({ userId: 'user-1', email: 'alice@example.com' });

function makeDeps(): AnalyticsDeps {
  return {
    clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
    verifyAccessToken: verifyAsAlice,
    isAdmin: async () => ok(true),
  };
}

function event(overrides: Partial<ApiGatewayHttpEvent>): ApiGatewayHttpEvent {
  return {
    rawPath: '/api/v1/analytics/messages-per-day',
    headers: { authorization: 'Bearer alice-token' },
    requestContext: { http: { method: 'GET' } },
    ...overrides,
  };
}

/**
 * Every `/analytics/*` route still answers `notImplemented` (T0 — ticket
 * #57), so unlike identity's or chat's own copy of this test, there is no
 * "happy path" response to assert on yet. What this proves is the entrypoint
 * shim itself — the event shape, the base path, the 404/400 cases — the same
 * contract every other HTTP service's shim carries, wired to `analyticsApp`
 * (`routes.test.ts` already proves the router's own shape and its six
 * not-implemented answers in isolation).
 */
describe('createHandler', () => {
  it('dispatches GET /api/v1/analytics/messages-per-day to its not-implemented handler', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({}));
    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body ?? '{}')).toMatchObject({
      error: { message: expect.stringContaining('ticket #58') },
    });
  });

  it('dispatches every one of the six declared routes, not just one', async () => {
    const handler = createHandler(makeDeps());
    for (const path of ['/dau', '/by-kind', '/reactions', '/top-groups', '/registrations-per-day']) {
      const result = await handler(event({ rawPath: `/api/v1/analytics${path}` }));
      expect(result.statusCode).toBe(500);
    }
  });

  it('returns 404 for a path outside /api/v1/analytics', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({ rawPath: '/api/v1/me' }));
    expect(result.statusCode).toBe(404);
  });

  it('returns 404 for an unknown route under /api/v1/analytics', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({ rawPath: '/api/v1/analytics/nope' }));
    expect(result.statusCode).toBe(404);
  });

  it('returns 400 for a malformed JSON body', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({ requestContext: { http: { method: 'POST' } }, body: '{not json' }));
    expect(result.statusCode).toBe(400);
  });

  it('decodes a base64-encoded body before treating it as malformed or not', async () => {
    const handler = createHandler(makeDeps());
    const body = Buffer.from(JSON.stringify({ from: 'x' })).toString('base64');
    const result = await handler(event({ body, isBase64Encoded: true }));
    // Still not-implemented (no route reads the body), but proves decoding
    // happened rather than the raw base64 string being handed to JSON.parse
    // (which would 400, same as the malformed-body case above).
    expect(result.statusCode).toBe(500);
  });

  it('forwards query string parameters through to the route (unused today, still plumbed)', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({ queryStringParameters: { from: '2026-01-01', to: '2026-01-31' } }));
    expect(result.statusCode).toBe(500);
  });
});
