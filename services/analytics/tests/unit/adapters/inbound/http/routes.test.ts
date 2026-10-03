import { describe, expect, it } from 'vitest';
import { analyticsApp } from '@analytics/adapters/inbound/http/routes.js';
import { FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';

describe('analyticsApp', () => {
  it('is mounted under the versioned api prefix, beside analytics/', () => {
    expect(analyticsApp.basePath).toBe('/api/v1/analytics');
  });

  it('covers exactly the eight documented routes, each declared and answering 501', () => {
    const signature = analyticsApp.routes.map((route) => `${route.method} ${route.path}`).sort();
    expect(signature).toEqual(
      [
        'get /messages-per-day', // FR-6.1, ticket #58
        'get /dau', // FR-6.2, ticket #58
        'get /by-kind', // FR-6.3, ticket #58
        'get /reactions', // FR-6.5, ticket #58
        'get /top-groups', // FR-6.4, ticket #59
        'get /registrations-per-day', // FR-6.6, ticket #60
        'get /me', // D-124, release #12 ticket S1
        'get /admin/by-user', // D-125, release #13 ticket S2
      ].sort(),
    );
  });

  // FR-6.4 (#59) and FR-6.6 (#60) still answer 501 unconditionally today —
  // neither handler reads `deps` or `request` at all yet, so this reuses the
  // same "never called" deps every route here used to share.
  const STILL_UNBUILT = new Set(['get /top-groups', 'get /registrations-per-day']);

  it('answers with the not-implemented shape, naming its ticket, for the two routes #58 does not own', async () => {
    // `notImplemented` carries `ErrorCode.Internal`, which `errorResponse` maps
    // to 500 (`platform/src/http/respond.ts`) — the same status chat's
    // declared-but-unbuilt routes answer with today
    // (`services/chat/tests/unit/adapters/inbound/http/handlers/read-state.test.ts`).
    const deps = {
      clock: { now: () => new Date() },
      verifyAccessToken: async () => {
        throw new Error('not called — neither stub handler touches a caller');
      },
    };
    const stillUnbuilt = analyticsApp.routes.filter((route) =>
      STILL_UNBUILT.has(`${route.method} ${route.path}`),
    );
    expect(stillUnbuilt).toHaveLength(2);
    for (const route of stillUnbuilt) {
      const response = await route.handler(deps, { headers: {}, params: {}, query: {}, body: undefined });
      expect(response.status).toBe(500);
      expect(response.body).toMatchObject({ error: { message: expect.stringContaining('ticket #') } });
    }
  });

  it('answers for real, past the not-implemented shape, for the four routes #58 built', async () => {
    const deps = {
      statistics: new FakeStatisticsReader(),
      clock: { now: () => new Date('2026-09-27T00:00:00.000Z') },
      verifyAccessToken: async () => ({
        ok: true as const,
        value: { userId: 'user-1', email: 'alice@example.com' },
      }),
    };
    // Release #13's seam: S2 fills it in and moves it into `built`.
    const SEAM_ONLY = new Set(['get /admin/by-user']);
    const built = analyticsApp.routes.filter(
      (route) =>
        !STILL_UNBUILT.has(`${route.method} ${route.path}`) &&
        !SEAM_ONLY.has(`${route.method} ${route.path}`),
    );
    expect(built).toHaveLength(5);
    for (const route of built) {
      const response = await route.handler(deps, {
        headers: { authorization: 'Bearer x' },
        params: {},
        query: {},
        body: undefined,
      });
      expect(response.status).toBe(200);
    }
  });
});
