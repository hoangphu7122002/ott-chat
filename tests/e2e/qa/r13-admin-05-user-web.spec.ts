import { test, expect } from '@playwright/test';
import { runId, signIn } from '@e2e/support/fixtures';
import { freshAccount, getStatus, SYSTEM_ROUTES } from '@e2e/qa/r13-admin-support';
import { EMPTY_TEXT, systemControl } from '@e2e/qa/r12-me-support';

/**
 * Plan §2 item 3 (D-125): "The user web has no System tab, `/statistics` shows
 * Mine, and `/statistics/me` still works." Runs against the user web (the
 * default baseURL).
 */

test('item 3: /statistics shows Mine and there is no System tab or system figure', async ({
  browser,
  request,
}) => {
  const u = await freshAccount(request, `uw${runId()}`);
  const page = await (await browser.newContext()).newPage();
  const sysCalls: string[] = [];
  page.on('request', (r) => {
    if (SYSTEM_ROUTES.some((s) => r.url().includes(s.split('?')[0]!))) sysCalls.push(r.url());
  });
  await signIn(page, u.email);
  await page.goto('/statistics');
  await page.waitForLoadState('networkidle').catch(() => undefined);

  await expect(
    page.getByText(EMPTY_TEXT),
    'a fresh user sees the Mine empty state on /statistics',
  ).toBeVisible({
    timeout: 15000,
  });
  expect(page.url()).toMatch(/\/statistics\/?$/);
  expect(await systemControl(page).count(), 'no System tab/link/button').toBe(0);
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/most active groups|top groups|registrations|daily active/i);
  expect(sysCalls, 'the user web must not call any system route').toEqual([]);
});

test('item 3: /statistics/me redirects to /statistics (old links keep working)', async ({
  browser,
  request,
}) => {
  const u = await freshAccount(request, `uwr${runId()}`);
  const page = await (await browser.newContext()).newPage();
  await signIn(page, u.email);
  await page.goto('/statistics/me');
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await expect(page).toHaveURL(/\/statistics\/?$/);
  await expect(page.getByText(EMPTY_TEXT)).toBeVisible({ timeout: 15000 });
  // and survives a reload
  await page.reload();
  await expect(page.getByText(EMPTY_TEXT)).toBeVisible({ timeout: 15000 });
});

test('item 3: the user web carries no admin entry points (nav, deep links to old system page)', async ({
  browser,
  request,
}) => {
  const u = await freshAccount(request, `uwn${runId()}`);
  const page = await (await browser.newContext()).newPage();
  await signIn(page, u.email);
  expect(await page.getByRole('link', { name: /admin/i }).count()).toBe(0);
  // the system routes are closed to this user at the API as well
  expect(await getStatus(request, SYSTEM_ROUTES[0], u.token)).toBe(403);
});
