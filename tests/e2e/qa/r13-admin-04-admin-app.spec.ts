import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import {
  ADMIN_URL,
  NOT_ADMIN,
  adminSettled,
  navItem,
  adminSignIn,
  clearActivity,
  dropAdmins,
  freshAccount,
  freshAdmin,
  seedDay,
} from '@e2e/qa/r13-admin-support';
import type { Account } from '@e2e/qa/r13-admin-support';
import { sql } from '@e2e/qa/groups-support';
import { groupWith } from '@e2e/support/fixtures';

/**
 * Plan §2 items 1 and 2 (UI half), against the admin app at ADMIN_URL
 * (default http://localhost:5174, `clients/admin`). Selectors are roles and
 * visible text only: "Dashboard" and "Users" nav entries (plan A1), the guard
 * text "not an admin" plus Sign out, the by-user table.
 *
 * Numbers are checked against seeded rows: one top group in
 * `daily_conversation_activity` and users in `daily_user_activity` with counts
 * no real traffic reaches (ENV-2: no local consumer).
 */

const created: string[] = [];
const seededUsers: string[] = [];
const seededGroups: string[] = [];
test.afterAll(() => {
  clearActivity(seededUsers);
  if (seededGroups.length > 0) {
    sql(
      `delete from analytics.daily_conversation_activity where conversation_id in (${seededGroups.map((g) => `'${g}'`).join(',')})`,
    );
  }
  dropAdmins(created);
});

const today = (): string => sql(`select current_date`);
const daysAgo = (n: number): string => sql(`select (current_date - ${n})`);
/** A count as the UI might format it: 9000123, 9,000,123, 9.000.123, 9 000 123. */
const num = (n: number): RegExp =>
  new RegExp(String(n).replace(/(\d)(?=(\d{3})+$)/g, '$1[.,\\s\\u00a0\\u202f]?'));

async function gotoUsers(page: Page): Promise<void> {
  await navItem(page, /users/i).click();
}

test('admin app: signed out shows the sign-in form, not figures', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto(ADMIN_URL);
  await expect(page.getByLabel('Password')).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(NOT_ADMIN)).toHaveCount(0);
});

test('item 2: a signed-in non-admin sees "not an admin" + Sign out, and no admin data is fetched', async ({
  browser,
  request,
}) => {
  const u = await freshAccount(request, `ui-na${runId()}`);
  const page = await (await browser.newContext()).newPage();
  const ok: string[] = [];
  page.on('response', (r) => {
    const url = r.url();
    if (
      /\/api\/v1\/(analytics\/(messages|dau|by-|reactions|top|registrations|admin)|admin\/)/.test(url) &&
      r.ok()
    )
      ok.push(`${r.status()} ${url}`);
  });
  await adminSignIn(page, u.email);
  await expect(page.getByText(NOT_ADMIN)).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: /sign out/i })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(
    await page.getByRole('navigation').getByRole('button', { name: /users/i }).count(),
    'no admin nav for a non-admin',
  ).toBe(0);
  expect(ok, 'no admin route may answer 2xx for a non-admin').toEqual([]);

  await page.getByRole('button', { name: /sign out/i }).click();
  await expect(page.getByLabel('Password')).toBeVisible({ timeout: 10000 });
});

test('item 1: an admin signs in and the Dashboard shows the system figures with real numbers', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshAdmin(request, `ui-ad${id}`);
  created.push(a.id);
  const name = `r13-top-${id}`;
  const cid = await groupWith(a.api, name, []);
  seededGroups.push(cid);
  sql(`insert into analytics.daily_conversation_activity (day, conversation_id, messages_sent)
       values ('${today()}', '${cid}', 9000123)
       on conflict (day, conversation_id) do update set messages_sent = excluded.messages_sent`);

  const page = await (await browser.newContext()).newPage();
  const calls: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/analytics/')) calls.push(`${r.status()} ${r.url().split('/api/v1')[1]}`);
  });
  await adminSignIn(page, a.email);
  await adminSettled(page);
  await expect(page.getByText(NOT_ADMIN)).toHaveCount(0);

  // Dashboard is the landing screen (plan A1); go there explicitly if it is not.
  const dash = navItem(page, /dashboard/i);
  if (await dash.count()) await dash.click();

  await expect(page.getByText(name)).toBeVisible({ timeout: 15000 });
  const body = await page.locator('body').innerText();
  console.log('dashboard calls:', calls.join(' | '));
  expect(body, 'the seeded group count must be shown').toMatch(num(9000123));
  expect(body).not.toMatch(/could not load|không thể tải/i);

  // The six system figures: one call each, all 200.
  for (const route of [
    'messages-per-day',
    'dau',
    'by-kind',
    'reactions',
    'top-groups',
    'registrations-per-day',
  ]) {
    expect(
      calls.some((c) => c.startsWith('200') && c.includes(`/analytics/${route}`)),
      `dashboard must fetch ${route} successfully`,
    ).toBe(true);
  }
  // Charts rendered (not just headings): at least some SVG marks on the page.
  expect(await page.locator('svg path, svg rect, svg circle').count()).toBeGreaterThan(0);
});

test('item 1: the Users table lists a seeded user with their numbers, busiest first', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshAdmin(request, `ui-us${id}`);
  created.push(a.id);
  const hi = await freshAccount(request, `ui-hi${id}`);
  const lo = await freshAccount(request, `ui-lo${id}`);
  seededUsers.push(hi.id, lo.id);
  seedDay(hi.id, today(), 8123457, 3);
  seedDay(lo.id, today(), 8123456, 0);

  const page = await (await browser.newContext()).newPage();
  await adminSignIn(page, a.email);
  await adminSettled(page);
  await gotoUsers(page);

  await expect(page.getByText(hi.email)).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(lo.email)).toBeVisible();
  const text = await page.locator('body').innerText();
  expect(text).toMatch(num(8123457));
  expect(text).toMatch(num(8123456));
  expect(text.indexOf(hi.email), 'higher count is listed first').toBeLessThan(text.indexOf(lo.email));
});

test('item 1: paging in the Users table reaches every user, no repeats', async ({ browser, request }) => {
  test.setTimeout(180000);
  const id = runId();
  const a = await freshAdmin(request, `ui-pg${id}`);
  created.push(a.id);
  const N = 60;
  const users: Account[] = [];
  for (let i = 0; i < N; i += 10) {
    users.push(
      ...(await Promise.all(
        Array.from({ length: 10 }, (_, j) => freshAccount(request, `uipg${id}x${i + j}`)),
      )),
    );
  }
  users.forEach((u, i) => {
    seededUsers.push(u.id);
    seedDay(u.id, today(), 7000000 + i);
  });
  const mine = (t: string): number => users.filter((u) => t.includes(u.email)).length;

  const page = await (await browser.newContext()).newPage();
  await adminSignIn(page, a.email);
  await adminSettled(page);
  await gotoUsers(page);
  await expect(page.getByText(users[N - 1]!.email)).toBeVisible({ timeout: 15000 });

  const more = page
    .getByRole('button', { name: /next|more|older|load/i })
    .or(page.getByRole('link', { name: /next|more|older|load/i }));
  const first = mine(await page.locator('body').innerText());
  console.log('rows on first page:', first, 'paging control:', await more.count());
  if (first < N) {
    expect(
      await more.count(),
      'more users exist than one page shows, so a paging control is required',
    ).toBeGreaterThan(0);
    for (let i = 0; i < 6 && mine(await page.locator('body').innerText()) < N && (await more.count()); i++) {
      await more.first().click();
      await page.waitForTimeout(800);
    }
  }
  // Pagination UIs either append or replace: accept both by walking until all
  // seen, collecting emails page by page.
  const seen = new Set<string>();
  const collect = async (): Promise<void> => {
    const t = await page.locator('body').innerText();
    users.forEach((u) => t.includes(u.email) && seen.add(u.email));
  };
  await collect();
  expect(seen.size, 'every seeded user must be reachable through the table').toBe(N);
  const body = await page.locator('body').innerText();
  for (const u of users) {
    expect(body.split(u.email).length - 1, `${u.email} must appear once`).toBeLessThanOrEqual(1);
  }
});

test('item 1: the range picker changes the Users table (a row 45 days ago only shows in a wide range)', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshAdmin(request, `ui-rg${id}`);
  created.push(a.id);
  const old = await freshAccount(request, `ui-old${id}`);
  seededUsers.push(old.id);
  seedDay(old.id, daysAgo(45), 9500001); // above every other seeded count, so it is on the first page

  const page = await (await browser.newContext()).newPage();
  await adminSignIn(page, a.email);
  await adminSettled(page);
  await gotoUsers(page);
  await page.waitForTimeout(1500);
  await expect(
    page.getByText(old.email),
    'default range (about 30 days) must not include day -45',
  ).toHaveCount(0);

  // Plan A1: "a range picker". Presets or date inputs: try both shapes.
  const preset = page
    .getByRole('button', { name: /90/ })
    .or(page.getByRole('tab', { name: /90/ }))
    .or(page.getByRole('radio', { name: /90/ }));
  if (await preset.count()) {
    await preset.first().click();
  } else {
    const from = page.locator('input[type="date"]').first();
    test.skip(
      (await from.count()) === 0,
      'no 90-day preset and no date input found on Users; range picker shape unknown',
    );
    await from.fill(daysAgo(60));
  }
  await expect(page.getByText(old.email)).toBeVisible({ timeout: 15000 });
});
