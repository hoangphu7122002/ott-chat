import { test, expect } from '@playwright/test';
import {
  ADMIN_URL,
  adminSettled,
  adminSignIn,
  dropAdmins,
  freshAccount,
  freshAdmin,
  navItem,
} from '@e2e/qa/r13-admin-support';
import { auditFor, call, dropAudit, passwordGrant, rid } from '@e2e/qa/r14-admin-support';

/** Plan §2 item 2: lock yourself or another admin is 409; the UI never offers it. */

const admins: string[] = [];
const targets: string[] = [];
test.afterAll(() => {
  dropAdmins(admins);
  dropAudit(targets);
});

test('item 2: API refuses locking yourself and another admin with 409, no audit, still signs in', async ({
  request,
}) => {
  const id = rid();
  const a = await freshAdmin(request, `r14a${id}`);
  const b = await freshAdmin(request, `r14b${id}`);
  admins.push(a.id, b.id);
  targets.push(a.id, b.id);

  for (const target of [a, b]) {
    const r = await call(request, 'POST', `/admin/users/${target.id}/lock`, a.token, { reason: 'x' });
    expect(r.status(), `lock ${target.email}`).toBe(409);
    expect((await passwordGrant(request, target.email)).status).toBe(200);
    expect(auditFor(target.id)).toEqual([]);
  }
});

test('item 2: UI has no Lock for yourself or another admin, and a stale click shows the 409 message', async ({
  browser,
  request,
}) => {
  const id = rid();
  const a = await freshAdmin(request, `r14a${id}`);
  const b = await freshAdmin(request, `r14b${id}`);
  const plain = await freshAccount(request, `r14p${id}`);
  admins.push(a.id, b.id);
  targets.push(a.id, b.id, plain.id);

  const page = await (await browser.newContext()).newPage();
  await adminSignIn(page, a.email);
  await adminSettled(page);
  await navItem(page, /accounts/i).click();
  const search = page.getByPlaceholder('Search by name or email');
  const row = (email: string) => page.getByRole('row').filter({ hasText: email });

  await search.fill(a.email);
  await expect(row(a.email)).toBeVisible({ timeout: 15000 });
  await expect(row(a.email).getByText('Admin', { exact: true })).toBeVisible();
  await expect(row(a.email).getByRole('button', { name: 'Lock', exact: true })).toHaveCount(0);

  await search.fill(b.email);
  await expect(row(b.email)).toBeVisible({ timeout: 15000 });
  await expect(row(b.email).getByText('Admin', { exact: true })).toBeVisible();
  await expect(row(b.email).getByRole('button', { name: 'Lock', exact: true })).toHaveCount(0);

  // Control: a plain user does get Lock.
  await search.fill(plain.email);
  await expect(row(plain.email).getByRole('button', { name: 'Lock', exact: true })).toBeVisible({
    timeout: 15000,
  });

  // Stale list: promote the user to admin by SQL, then click Lock on the old row.
  const { makeAdmin } = await import('@e2e/qa/r13-admin-support');
  makeAdmin(plain.id, plain.email);
  admins.push(plain.id);
  await row(plain.email).getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText('You cannot lock yourself or another admin.')).toBeVisible({ timeout: 10000 });
  expect((await passwordGrant(request, plain.email)).status).toBe(200);
  expect(auditFor(plain.id)).toEqual([]);
  void ADMIN_URL;
});
