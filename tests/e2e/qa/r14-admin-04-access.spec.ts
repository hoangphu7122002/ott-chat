import { test, expect } from '@playwright/test';
import { dropAdmins, freshAccount, freshAdmin } from '@e2e/qa/r13-admin-support';
import { auditFor, call, dropAudit, passwordGrant, rid } from '@e2e/qa/r14-admin-support';

/** Plan §2 item 4: 403 for a non-admin and 401 without a token, on all four routes. */

const admins: string[] = [];
const targets: string[] = [];
test.afterAll(() => {
  dropAdmins(admins);
  dropAudit(targets);
});

type Route = readonly ['GET' | 'POST', string];
const routesFor = (target: string): Route[] => [
  ['GET', '/admin/users'],
  ['POST', `/admin/users/${target}/lock`],
  ['POST', `/admin/users/${target}/unlock`],
  ['GET', '/admin/moderation'],
];

test('item 4: non-admin gets 403 on all four routes and nothing is locked', async ({ request }) => {
  const id = rid();
  const na = await freshAccount(request, `r14n${id}`);
  const victim = await freshAccount(request, `r14v${id}`);
  targets.push(victim.id);
  for (const [m, p] of routesFor(victim.id)) {
    const r = await call(request, m, p, na.token, m === 'POST' ? {} : undefined);
    expect(r.status(), `${m} ${p}`).toBe(403);
    const body = await r.text();
    expect(body).not.toContain(victim.email);
  }
  expect((await passwordGrant(request, victim.email)).status).toBe(200);
  expect(auditFor(victim.id)).toEqual([]);
});

test('item 4: no token or a bad token gives 401 on all four routes', async ({ request }) => {
  const id = rid();
  const victim = await freshAccount(request, `r14v${id}`);
  targets.push(victim.id);
  for (const [m, p] of routesFor(victim.id)) {
    expect(
      (await call(request, m, p, undefined, m === 'POST' ? {} : undefined)).status(),
      `none ${m} ${p}`,
    ).toBe(401);
    expect(
      (await call(request, m, p, 'not-a-jwt', m === 'POST' ? {} : undefined)).status(),
      `garbage ${m} ${p}`,
    ).toBe(401);
  }
  expect((await passwordGrant(request, victim.email)).status).toBe(200);
  expect(auditFor(victim.id)).toEqual([]);
});

test('item 4: a revoked admin (soft-deleted row) gets 403 too', async ({ request }) => {
  const id = rid();
  const a = await freshAdmin(request, `r14r${id}`);
  admins.push(a.id);
  const { revokeAdmin } = await import('@e2e/qa/r13-admin-support');
  revokeAdmin(a.id);
  for (const [m, p] of routesFor(a.id)) {
    expect((await call(request, m, p, a.token, m === 'POST' ? {} : undefined)).status(), `${m} ${p}`).toBe(
      403,
    );
  }
});
