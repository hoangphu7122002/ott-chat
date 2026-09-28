import { test, expect } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import { armWatch, dumpStorage, leaks, signInUi, signOutUi, watchDom } from '@e2e/qa/privacy-support';
import {
  clearMyActivityRows,
  freshUser,
  gotoMine,
  seedMyActivityRow,
  waitForMyActivity,
} from '@e2e/qa/r12-me-support';

/**
 * Plan §2 item 5, D-119 (§19) — "After signing out and signing in as another
 * user, the second user never sees the first user's 'Mine' figures." Same
 * privacy contract `privacy-01-signout.spec.ts` already proves for the chat
 * screens; this file proves it for `/statistics/me`, including the one shape
 * unique to a number rather than a name: a query response held in flight
 * across the sign-out/sign-in boundary must never paint on the new user's
 * screen "not even for a frame".
 *
 * A's message count is seeded directly into `analytics.daily_user_activity`
 * — the local stack has no analytics consumer (ENV-2, see
 * `r12-me-support.ts#seedMyActivityRow`), so a real send never reaches that
 * table here.
 *
 * ### Why the count is a fresh 7-digit random number, not a fixed "47"
 *
 * The first version of this file used a fixed `47`. It "leaked" on every
 * run — into `dumpStorage`'s reading of B's *own* freshly-created
 * conversation id, run tag and email (`runId()` is `Date.now()` plus a
 * random suffix, and a 13-digit epoch millisecond value contains almost any
 * given 2-digit substring somewhere). Measured: B's storage blob contained
 * `47` eight times, every one of them part of B's own group name, display
 * name or email, none of them A's figure — a genuine false positive, not a
 * privacy defect (confirmed separately: the DOM watch and both `innerText`
 * snapshots — during the hold and after — stayed at "No activity in this
 * period" throughout). A random 7-digit number keeps the collision
 * probability low enough that a real hit means something.
 */

const A_MESSAGE_COUNT = 1_000_000 + Math.floor(Math.random() * 8_000_000);

test('P-me1: A views Mine, signs out — A’s figures and cache are gone', async ({ browser, request }) => {
  const id = runId();
  const a = await freshUser(request, `pma${id}`);
  seedMyActivityRow(a.id, { messagesSent: A_MESSAGE_COUNT, reactionsGiven: 0 });

  try {
    await waitForMyActivity(a.api, (act) => act.totals.messagesSent === A_MESSAGE_COUNT, {
      label: 'A settled before viewing Mine',
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto('/');
    await signInUi(page, a.email);
    await gotoMine(page);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.waitForTimeout(1500);

    const before = await dumpStorage(page);
    console.log('BEFORE sign-out — contains A’s count?', leaks(before, [String(A_MESSAGE_COUNT)]));

    await signOutUi(page);
    await page.waitForTimeout(1000);
    const after = await dumpStorage(page);
    const stillThere = leaks(after, [String(A_MESSAGE_COUNT), a.id]);
    console.log('AFTER sign-out — leaked markers:', JSON.stringify(stillThere));
    expect(stillThere, 'A’s Mine figures/id must not survive sign-out in storage').toEqual([]);
    await ctx.close();
  } finally {
    clearMyActivityRows([a.id]);
  }
});

test('P-me2: B signs in after A — B never sees A’s Mine figures, even with the response held', async ({
  browser,
  request,
}) => {
  const id = runId();
  const a = await freshUser(request, `pmb-a${id}`);
  const b = await freshUser(request, `pmb-b${id}`);
  seedMyActivityRow(a.id, { messagesSent: A_MESSAGE_COUNT, reactionsGiven: 0 });
  await waitForMyActivity(a.api, (act) => act.totals.messagesSent === A_MESSAGE_COUNT, {
    label: 'A settled',
  });

  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const sink = await watchDom(page, [String(A_MESSAGE_COUNT)]);
    await page.goto('/');
    await signInUi(page, a.email);
    await gotoMine(page);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.waitForTimeout(1500);
    console.log('A on Mine, URL:', page.url());

    await signOutUi(page);

    // Hold every API call B makes for 4s, same technique privacy-01 uses, so a
    // race between "the new user's own fetch lands" and "the old cache paints
    // first" has time to show itself.
    await page.route('**/api/v1/**', async (route) => {
      await new Promise((r) => setTimeout(r, 4000));
      await route.continue().catch(() => undefined);
    });
    await armWatch(page);
    await signInUi(page, b.email, false);
    await page.waitForTimeout(1000);
    await gotoMine(page);
    await page.waitForTimeout(2500); // inside the 4s hold
    const duringHold = await page.locator('body').innerText();
    console.log(
      'B on Mine during the hold:',
      JSON.stringify(duringHold.slice(0, 400)),
      'hits so far:',
      sink.hits,
    );

    await page.waitForTimeout(3000); // past the hold
    const afterHold = await page.locator('body').innerText();
    console.log('B on Mine after the hold:', JSON.stringify(afterHold.slice(0, 400)));

    expect(sink.hits, 'A’s message count must never appear on B’s screen, not even mid-transition').toEqual(
      [],
    );

    const dump = await dumpStorage(page);
    const leaked = leaks(dump, [String(A_MESSAGE_COUNT), a.id]);
    console.log('B session storage — leaked A markers:', JSON.stringify(leaked));
    expect(leaked, 'A’s figures/id must not be sitting in B’s storage either').toEqual([]);
    await ctx.close();
  } finally {
    clearMyActivityRows([a.id]);
  }
});
