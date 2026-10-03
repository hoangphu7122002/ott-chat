import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { runId, signIn } from '@e2e/support/fixtures';
import { freshUser } from '@e2e/qa/r12-me-support';
import { dropAdmins, freshAdmin } from '@e2e/qa/r13-admin-support';

/**
 * D-125 (release #13): the six system routes are admin-only and the System
 * page left the user web, so the original assertions (any signed-in user gets
 * 200 on the six routes; /statistics renders the System page) are replaced by
 * their D-125 equivalents: an admin still gets 200 on all six, and /statistics
 * on the user web renders Mine without load failures.
 *
 * Plan §2 item 3 — "`/statistics` still shows the system-wide figures, and
 * every existing stats spec passes."
 *
 * This file is a smoke check that D-124/W1 did not regress the system page
 * or its six existing routes — not a replacement for the real regression:
 * run `tests/e2e/qa/stats-*` too (see the run command in this round's
 * final report). A shared route table (`routes.ts`) and a shared page
 * (`StatisticsPage.tsx`) are exactly the shape that a same-file addition
 * (`/me`) can silently break for everyone else — the F-18 pattern this repo
 * has already paid for once (`tools/dev-server/main.ts`'s own comment on
 * exactly that failure mode).
 */

const OUT = tmpdir();
const admins: string[] = [];
test.afterAll(() => dropAdmins(admins));

const SYSTEM_ENDPOINTS = [
  '/analytics/messages-per-day?days=30',
  '/analytics/dau?days=30',
  '/analytics/by-kind?days=30',
  '/analytics/reactions?days=30',
  '/analytics/top-groups?limit=5',
  '/analytics/registrations-per-day?from=2026-08-29&to=2026-09-27',
] as const;

test('FR-6/D-125: every system /analytics/* route still answers 200 for an admin', async ({ request }) => {
  const id = runId();
  const a = await freshAdmin(request, `sys${id}`);
  admins.push(a.id);
  const bad: string[] = [];
  for (const path of SYSTEM_ENDPOINTS) {
    const r = await request.get(`/api/v1${path}`, { headers: { Authorization: `Bearer ${a.token}` } });
    console.log(`${path} -> ${r.status()}`);
    if (r.status() !== 200) bad.push(`${path} -> ${r.status()} ${(await r.text()).slice(0, 200)}`);
  }
  expect(bad, 'no existing system route may regress').toEqual([]);
});

test('FR-6/D-125: /statistics (Mine) renders for a signed-in user, no load failures', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshUser(request, `sysui${id}`);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const calls: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/analytics')) calls.push(`${r.status()} ${r.url()}`);
  });
  await signIn(page, a.email);
  await page.goto('/statistics');
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(1500);
  const body = await page.locator('body').innerText();
  writeFileSync(`${OUT}/r12-me-system-page.txt`, body);
  console.log('/statistics analytics calls:\n' + calls.join('\n'));
  await page.screenshot({ path: `${OUT}/r12-me-system-page.png`, fullPage: true });

  expect(body, 'no figure may fail to load on the system page').not.toContain('Could not load');
  expect(
    calls.some((c) => !c.startsWith('200') && !c.startsWith('304')),
    'every analytics call on the user web must succeed (only /analytics/me is open to a user)',
  ).toBe(false);
  await ctx.close();
});
