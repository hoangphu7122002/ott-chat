import { test, expect } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import {
  ADMIN_ROUTES,
  BAD_AUTH,
  SYSTEM_ROUTES,
  BY_USER,
  dropAdmins,
  freshAccount,
  freshAdmin,
  getStatus,
  makeAdmin,
  revokeAdmin,
} from '@e2e/qa/r13-admin-support';

/**
 * Plan §2 item 2 (API half): "Their token gets 403 on all six system routes
 * and on /analytics/admin/by-user, and 401 without a token." D-125: one gate,
 * `authenticateAdmin` — 401 without a valid token, 403 without a live
 * `identity.account_roles` admin row (D-161). `/admin/me` (identity) is the same gate.
 */

const created: string[] = [];
test.afterAll(() => dropAdmins(created));

test('D-125: every admin route is 401 without a valid token', async ({ request }) => {
  const bad: string[] = [];
  for (const path of ADMIN_ROUTES) {
    for (const [label, headers] of BAD_AUTH) {
      const r = await request.get(`/api/v1${path}`, { headers });
      if (r.status() !== 401) bad.push(`${path} [${label}] -> ${r.status()}`);
    }
  }
  console.log('non-401:', JSON.stringify(bad, null, 2));
  expect(bad).toEqual([]);
});

test('D-125: a signed-in non-admin gets 403 on /admin/me, the six system routes and by-user', async ({
  request,
}) => {
  const u = await freshAccount(request, `na${runId()}`);
  const bad: string[] = [];
  for (const path of ADMIN_ROUTES) {
    const s = await getStatus(request, path, u.token);
    console.log(`non-admin ${path} -> ${s}`);
    if (s !== 403) bad.push(`${path} -> ${s}`);
  }
  expect(bad, 'a non-admin must get 403, not 200/404/500').toEqual([]);
});

test('D-125: a non-admin still has GET /analytics/me (D-124 stays open to every user)', async ({
  request,
}) => {
  const u = await freshAccount(request, `me${runId()}`);
  expect(await getStatus(request, '/analytics/me', u.token)).toBe(200);
});

test('D-125: an admin gets 200 and the right shapes on every admin route', async ({ request }) => {
  const a = await freshAdmin(request, `ad${runId()}`);
  created.push(a.id);

  const me = (await a.api.get('/admin/me')) as { userId: string; email: string; displayName: string };
  console.log('/admin/me:', JSON.stringify(me));
  expect(me.userId).toBe(a.id);
  expect(me.email).toBe(a.email);
  expect(typeof me.displayName).toBe('string');

  for (const path of SYSTEM_ROUTES) {
    expect(await getStatus(request, path, a.token), path).toBe(200);
  }
  const mpd = (await a.api.get(SYSTEM_ROUTES[0])) as { points: unknown[] };
  expect(Array.isArray(mpd.points)).toBe(true);
  const kinds = (await a.api.get(SYSTEM_ROUTES[2])) as { kinds: unknown[] };
  expect(Array.isArray(kinds.kinds)).toBe(true);
  const top = (await a.api.get(SYSTEM_ROUTES[4])) as { groups: unknown[] };
  expect(Array.isArray(top.groups)).toBe(true);

  const page = (await a.api.get(BY_USER)) as { items: unknown[]; nextCursor: string | null };
  expect(Array.isArray(page.items)).toBe(true);
  expect(page.nextCursor === null || typeof page.nextCursor === 'string').toBe(true);
});

test('D-125: the gate follows the table live — revoked (deleted_at) is 403, restored is 200', async ({
  request,
}) => {
  const a = await freshAdmin(request, `rv${runId()}`);
  created.push(a.id);
  expect(await getStatus(request, '/admin/me', a.token)).toBe(200);
  expect(await getStatus(request, SYSTEM_ROUTES[1], a.token)).toBe(200);

  revokeAdmin(a.id);
  expect(await getStatus(request, '/admin/me', a.token), 'identity must see the revoke').toBe(403);
  expect(await getStatus(request, SYSTEM_ROUTES[1], a.token), 'analytics must see the revoke').toBe(403);
  expect(await getStatus(request, BY_USER, a.token)).toBe(403);

  makeAdmin(a.id, a.email);
  expect(await getStatus(request, '/admin/me', a.token)).toBe(200);
});

test('D-125: admin routes are GET-only reads — a non-admin cannot reach them with another verb either', async ({
  request,
}) => {
  const u = await freshAccount(request, `vb${runId()}`);
  const r = await request.post(`/api/v1${BY_USER}`, {
    headers: { Authorization: `Bearer ${u.token}` },
    data: {},
  });
  console.log('POST by-user ->', r.status());
  expect(r.status(), 'must never be 2xx for a non-admin').toBeGreaterThanOrEqual(400);
});
