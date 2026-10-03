import { test, expect } from '@playwright/test';
import { dropAdmins, freshAccount, freshAdmin } from '@e2e/qa/r13-admin-support';
import {
  auditFor,
  call,
  dropAudit,
  passwordGrant,
  rid,
  searchUsers,
  setDisplayName,
} from '@e2e/qa/r14-admin-support';

/** Plan §2 item 1: find (accent-insensitive), lock with a reason, sign-in refused, unlock, audit. */

const admins: string[] = [];
const targets: string[] = [];
test.afterAll(() => {
  dropAdmins(admins);
  dropAudit(targets);
});

test('item 1: search by email part and by name with accents ignored', async ({ request }) => {
  const id = rid();
  const admin = await freshAdmin(request, `r14a${id}`);
  admins.push(admin.id);
  const u = await freshAccount(request, `r14s${id}`);
  targets.push(u.id);
  setDisplayName(u.id, `Nguyễn Thị Hương ${id}`);

  const byEmail = await searchUsers(request, admin.token, u.email.slice(3, -8));
  expect(byEmail.map((x) => x.userId)).toContain(u.id);

  for (const q of [
    `Nguyen Thi Huong ${id}`,
    `nguyen thi huong ${id}`,
    `HUONG ${id}`,
    `Nguyễn Thị Hương ${id}`,
    `thi huong`,
  ]) {
    const hits = await searchUsers(request, admin.token, q);
    expect(
      hits.map((x) => x.userId),
      `q=${q}`,
    ).toContain(u.id);
  }
  const miss = await searchUsers(request, admin.token, `zzz-no-such-${id}`);
  expect(miss).toEqual([]);
  const hit = (await searchUsers(request, admin.token, `Huong ${id}`)).find((x) => x.userId === u.id)!;
  expect(hit.email).toBe(u.email);
  expect(hit.lockedUntil).toBeNull();
  expect(hit.isAdmin).toBe(false);
  expect(hit.deleted).toBe(false);
});

test('item 1: lock with a reason blocks password grant; unlock restores; audit has both rows', async ({
  request,
}) => {
  const id = rid();
  const admin = await freshAdmin(request, `r14a${id}`);
  admins.push(admin.id);
  const u = await freshAccount(request, `r14l${id}`);
  targets.push(u.id);

  expect((await passwordGrant(request, u.email)).status).toBe(200);

  const reason = `spam wave ${id}`;
  const lock = await call(request, 'POST', `/admin/users/${u.id}/lock`, admin.token, { reason });
  expect(lock.status(), await lock.text()).toBe(204);

  const denied = await passwordGrant(request, u.email);
  console.log('locked grant:', denied.status, denied.body.slice(0, 120));
  expect(denied.status, 'locked user must not get a session').toBeGreaterThanOrEqual(400);
  expect(denied.body).not.toContain('access_token');

  const listed = (await searchUsers(request, admin.token, u.email)).find((x) => x.userId === u.id)!;
  expect(listed.lockedUntil).not.toBeNull();
  expect(new Date(listed.lockedUntil!).getTime()).toBeGreaterThan(Date.now());

  const unlock = await call(request, 'POST', `/admin/users/${u.id}/unlock`, admin.token);
  expect(unlock.status(), await unlock.text()).toBe(204);
  const ok = await passwordGrant(request, u.email);
  expect(ok.status, ok.body).toBe(200);
  const after = (await searchUsers(request, admin.token, u.email)).find((x) => x.userId === u.id)!;
  expect(after.lockedUntil).toBeNull();

  const audit = auditFor(u.id);
  expect(audit.length, JSON.stringify(audit)).toBe(2);
  const [a1, a2] = audit;
  expect(a1![0]).toMatch(/lock/i);
  expect(a1![0]).not.toMatch(/unlock/i);
  expect(a1![1]).toBe(admin.id);
  expect(a1![2]).toBe(u.id);
  expect(a1![3]).toBe(reason);
  expect(a2![0]).toMatch(/unlock/i);
  expect(a2![1]).toBe(admin.id);
  expect(a2![2]).toBe(u.id);
});

test('item 1: unknown user is 404 and writes no audit row', async ({ request }) => {
  const id = rid();
  const admin = await freshAdmin(request, `r14a${id}`);
  admins.push(admin.id);
  const ghost = crypto.randomUUID();
  targets.push(ghost);
  expect((await call(request, 'POST', `/admin/users/${ghost}/lock`, admin.token, {})).status()).toBe(404);
  expect((await call(request, 'POST', `/admin/users/${ghost}/unlock`, admin.token)).status()).toBe(404);
  expect(auditFor(ghost)).toEqual([]);
});
