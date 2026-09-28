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
  mineControl,
  seedMyActivityRow,
  sendTexts,
  systemControl,
} from '@e2e/qa/r12-me-support';

/** Plan §2 item 4 — tabs deep-link, reload, Back; English/Vietnamese; empty/loading/error states. */

const OUT = tmpdir();

test('W1: /statistics/me deep-links, survives reload, and Back returns to /statistics', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshUser(request, `tab${id}`);
  await sendTexts(a, 1, id);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, a.email);

  // Deep link straight to the personal view.
  await gotoMine(page);
  console.log('deep-linked URL:', page.url());
  expect(page.url()).toContain('/statistics/me');

  // Reload must keep the same view, not bounce to System.
  await page.reload();
  await page.waitForLoadState('networkidle').catch(() => undefined);
  console.log('URL after reload:', page.url());
  expect(page.url(), 'a reload on /statistics/me must stay on /statistics/me').toContain('/statistics/me');

  // Now go to System via the tab control, then Back should return here.
  await gotoSystem(page);
  console.log('URL after gotoSystem:', page.url());
  await gotoMine(page);
  await page.goBack();
  await page.waitForLoadState('networkidle').catch(() => undefined);
  console.log('URL after Back:', page.url());
  expect(page.url(), 'Back from Mine must land on System').not.toContain('/statistics/me');
  await ctx.close();
});

test('W1: the tab control itself switches views (System <-> Mine), if it exists yet', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshUser(request, `tabctl${id}`);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, a.email);
  await gotoSystem(page);
  await page.waitForLoadState('networkidle').catch(() => undefined);

  const mine = mineControl(page);
  const mineCount = await mine.count();
  console.log('Mine control matches:', mineCount);
  test.info().annotations.push({
    type: mineCount > 0 ? 'diagnostic' : 'not-asserted',
    description:
      mineCount > 0
        ? 'a Mine tab/link/button was found from /statistics'
        : 'no control named "Mine" (en) / "Của tôi" (vi) found yet on /statistics — W1 may not be merged, or uses different wording',
  });
  if (mineCount === 0) {
    test.skip(true, 'no Mine control found on /statistics yet');
  }
  await mine.first().click();
  await page.waitForLoadState('networkidle').catch(() => undefined);
  console.log('URL after clicking Mine:', page.url());
  expect(page.url()).toContain('/statistics/me');

  const system = systemControl(page);
  await system.first().click();
  await page.waitForLoadState('networkidle').catch(() => undefined);
  console.log('URL after clicking System:', page.url());
  expect(page.url()).not.toContain('/statistics/me');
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
