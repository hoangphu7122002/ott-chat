import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { runId, signIn } from '@e2e/support/fixtures';
import { switchLocale } from '@e2e/qa/r11-groups-support';
import {
  EMPTY_TEXT,
  clearMyActivityRows,
  freshUser,
  gotoMine,
  gotoSystem,
  seedMyActivityRow,
  sendTexts,
  systemControl,
} from '@e2e/qa/r12-me-support';

/** Plan §2 item 4 — tabs deep-link, reload, Back; English/Vietnamese; empty/loading/error states. */

const OUT = tmpdir();

// D-125 (release #13): there are no tabs any more. The two tests that exercised
// the System <-> Mine tab control are replaced by: /statistics/me redirects to
// /statistics (which is Mine), and survives a reload.
test('D-125: /statistics/me redirects to /statistics, survives reload, Back does not trap', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshUser(request, `tab${id}`);
  await sendTexts(a, 1, id);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, a.email);

  await gotoMine(page);
  console.log('deep-linked URL:', page.url());
  expect(page.url(), '/statistics/me must redirect to /statistics').toMatch(/\/statistics\/?$/);

  await page.reload();
  await page.waitForLoadState('networkidle').catch(() => undefined);
  expect(page.url()).toMatch(/\/statistics\/?$/);

  await page.goto('/profile');
  await page.goBack();
  await page.waitForLoadState('networkidle').catch(() => undefined);
  expect(page.url(), 'Back lands on /statistics, not a redirect loop').toMatch(/\/statistics\/?$/);
  await ctx.close();
});

test('D-125: no Mine/System tab control on /statistics (the page is Mine only)', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshUser(request, `tabctl${id}`);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, a.email);
  await gotoSystem(page);
  expect(await systemControl(page).count(), 'no System control').toBe(0);
  await ctx.close();
});

test('W1: English and Vietnamese labels on /statistics/me', async ({ browser, request }) => {
  const id = runId();
  const a = await freshUser(request, `i18n${id}`);
  await sendTexts(a, 1, id);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, a.email);
  await gotoMine(page);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(1000);
  const en = await page.locator('body').innerText();
  writeFileSync(`${OUT}/r12-me-i18n-en.txt`, en);
  console.log('EN /statistics/me:', JSON.stringify(en.slice(0, 500)));

  await switchLocale(page, 'vi');
  await gotoMine(page);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(1000);
  const vi = await page.locator('body').innerText();
  writeFileSync(`${OUT}/r12-me-i18n-vi.txt`, vi);
  console.log('VI /statistics/me:', JSON.stringify(vi.slice(0, 500)));

  expect(vi, 'the Vietnamese screen must not be the raw English strings').not.toBe(en);
  await ctx.close();
});

test('W1: empty — a fresh user with no activity sees "No activity in this period"', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshUser(request, `empty${id}`); // registered, zero messages/reactions sent
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, a.email);
  await gotoMine(page);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(1500);
  const body = await page.locator('body').innerText();
  writeFileSync(`${OUT}/r12-me-empty.txt`, body);
  console.log('empty /statistics/me body:', JSON.stringify(body.slice(0, 500)));
  expect(body).toContain(EMPTY_TEXT);
  await ctx.close();
});

test('W1: loading — the page never claims 0 while /analytics/me is still pending', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshUser(request, `loading${id}`);
  const N = 4;
  // ENV-2: no local consumer, so the row is seeded directly (ground truth);
  // the hold below only delays the already-correct HTTP response, on the
  // frontend side, which is independent of that gap. See `r12-me-support.ts`.
  seedMyActivityRow(a.id, { messagesSent: N, reactionsGiven: 0 });

  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await signIn(page, a.email);
    await page.route('**/api/v1/analytics/me**', async (route) => {
      await new Promise((r) => setTimeout(r, 3000));
      await route.continue().catch(() => undefined);
    });
    await gotoMine(page);
    await page.waitForTimeout(1200); // inside the 3s hold: the real answer (N messages) cannot have arrived yet
    const duringLoad = await page.locator('body').innerText();
    writeFileSync(`${OUT}/r12-me-loading.txt`, duringLoad);
    console.log('body while /analytics/me is held:', JSON.stringify(duringLoad.slice(0, 600)));

    // A false "0" for a user who actually has N>0 activity is the defect this
    // guards: look for a bare 0 sitting next to a messages-ish word, in either
    // language, while the real answer is still in flight.
    const falseZero = /\b0\b[^0-9]{0,20}(messages?|tin nhắn)|(\bmessages?|tin nhắn)[^0-9]{0,20}\b0\b/i.test(
      duringLoad,
    );
    console.log('false "0 messages" while loading:', falseZero);
    expect(falseZero, 'must not render 0 messages while the real figure is still loading').toBe(false);

    await page.waitForTimeout(2500); // past the hold
    const settled = await page.locator('body').innerText();
    console.log('body once /analytics/me resolves:', JSON.stringify(settled.slice(0, 600)));
    expect(settled, 'once loaded, the real N must appear').toContain(String(N));
    await ctx.close();
  } finally {
    clearMyActivityRows([a.id]);
  }
});

test('W1: error — a 500 from /analytics/me shows an error state, not a silent 0 or blank page', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshUser(request, `error${id}`);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, a.email);
  await page.route('**/api/v1/analytics/me**', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'boom' }),
    });
  });
  await gotoMine(page);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(1500);
  const body = await page.locator('body').innerText();
  writeFileSync(`${OUT}/r12-me-error.txt`, body);
  console.log('body after a 500 from /analytics/me:', JSON.stringify(body.slice(0, 600)));
  await page.screenshot({ path: `${OUT}/r12-me-error.png`, fullPage: true });

  // "Could not load …" is this app's existing wording for exactly this
  // failure on the System page (StatisticsPage.tsx's ChartCard); Mine reuses
  // StatTile/ChartCard per the plan, so the same text is the expectation
  // rather than a guess.
  expect(body, 'a truthful error state, not a blank or falsely-zero page').toMatch(/could not load/i);
  await ctx.close();
});
