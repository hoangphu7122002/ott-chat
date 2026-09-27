import { describe, expect, it } from 'vitest';
import { analyticsApp } from '@analytics/adapters/inbound/http/routes.js';

describe('analyticsApp', () => {
  it('is mounted under the versioned api prefix, beside analytics/', () => {
    expect(analyticsApp.basePath).toBe('/api/v1/analytics');
  });

  it('covers exactly the six documented routes, each declared and answering 501', () => {
    const signature = analyticsApp.routes.map((route) => `${route.method} ${route.path}`).sort();
    expect(signature).toEqual(
      [
        'get /messages-per-day', // FR-6.1, ticket #58
        'get /dau', // FR-6.2, ticket #58
        'get /by-kind', // FR-6.3, ticket #58
        'get /reactions', // FR-6.5, ticket #58
        'get /top-groups', // FR-6.4, ticket #59
        'get /registrations-per-day', // FR-6.6, ticket #60
      ].sort(),
    );
  });

  it('answers with the not-implemented shape, naming its ticket, for every route today', async () => {
    // `notImplemented` carries `ErrorCode.Internal`, which `errorResponse` maps
    // to 500 (`platform/src/http/respond.ts`) — the same status chat's
    // declared-but-unbuilt routes answer with today
    // (`services/chat/tests/unit/adapters/inbound/http/handlers/read-state.test.ts`).
    const deps = {
      clock: { now: () => new Date() },
      verifyAccessToken: async () => {
        throw new Error('not called — every route here answers before touching a caller');
      },
    };
    for (const route of analyticsApp.routes) {
      const response = await route.handler(deps, { headers: {}, params: {}, query: {}, body: undefined });
      expect(response.status).toBe(500);
      expect(response.body).toMatchObject({ error: { message: expect.stringContaining('ticket #') } });
    }
  });
});
