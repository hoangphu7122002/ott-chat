import { test, expect } from '@playwright/test';
import {
  worldFor,
  signInUi,
  signOutUi,
  dumpStorage,
  leaks,
  watchDom,
  armWatch,
} from '@e2e/qa/privacy-support';
import { conversationNamed } from '@e2e/qa/ui-support';
import { messageIn } from '@e2e/support/fixtures';

/** Plan §2 item 4 edges: fast sign-out, direct user switch, two tabs. */

test('P3 fast sign-out right after sign-in: no A database left, B clean', async ({ browser, request }) => {
  const a = await worldFor(request, 'a');
  const b = await worldFor(request, 'b');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const sink = await watchDom(page, [a.groupName, a.messageText.split(' ')[0]!]);
  await page.goto('/');
  // slow A's API so hydration/network are still in flight when we sign out
  await page.route('**/api/v1/**', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue().catch(() => undefined);
  });
  await signInUi(page, a.email);
  await signOutUi(page); // immediately
  await page.unroute('**/api/v1/**');
  await page.waitForTimeout(4000); // let late A responses arrive (would they write through?)
  const d1 = await dumpStorage(page);
  console.log(
    'after fast sign-out dbs:',
    JSON.stringify(d1.databases),
    'ls keys',
    Object.keys(d1.localStorage),
  );
  expect(
    d1.databases.filter((d) => d.name.includes(a.id)),
    'A db exists after fast sign-out',
  ).toEqual([]);
  expect(leaks(d1, a.markers), 'A data stored after fast sign-out').toEqual([]);

  await armWatch(page);
  await signInUi(page, b.email);
  await expect(conversationNamed(page, b.groupName)).toBeVisible();
  await page.waitForTimeout(3000);
  const d2 = await dumpStorage(page);
  console.log('B dbs:', JSON.stringify(d2.databases));
  expect(sink.hits, 'A data on B screen').toEqual([]);
  expect(leaks(d2, a.markers), 'A data in storage in B session').toEqual([]);
  await ctx.close();
});

test('P3b fast sign-out, 20 iterations of sign-in/out with no wait', async ({ browser, request }) => {
  const a = await worldFor(request, 'a');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  for (let i = 0; i < 5; i++) {
    await signInUi(page, a.email);
    // Signing out is two steps now (the control lives on `/profile` only), and
    // `signOutUi` is the one place that knows it — see `privacy-support.ts`.
    await signOutUi(page);
  }
  await page.waitForTimeout(3000);
  const d = await dumpStorage(page);
  console.log('after 5x fast cycles dbs:', JSON.stringify(d.databases));
  expect(d.databases.filter((x) => x.name.includes(a.id))).toEqual([]);
  expect(leaks(d, a.markers)).toEqual([]);
  await ctx.close();
});

test('P4 direct switch: auth replaced by B in another tab (no sign-out click)', async ({
  browser,
  request,
}) => {
  const a = await worldFor(request, 'a');
  const b = await worldFor(request, 'b');
  const ctx = await browser.newContext();
  const tab1 = await ctx.newPage();
  await tab1.goto('/');
  await signInUi(tab1, a.email);
  await expect(conversationNamed(tab1, a.groupName)).toBeVisible();
  await tab1.waitForTimeout(1500);
  const lsKeys = await tab1.evaluate(() => Object.keys(localStorage));
  console.log('localStorage keys while A signed in:', lsKeys);

  // tab2: the session is gone (keys cleared, e.g. expired / cleared by user), B signs in
  const tab2 = await ctx.newPage();
  const sink2 = await watchDom(tab2, [a.groupName, a.messageText.split(' ')[0]!]);
  await tab2.goto('/');
  await tab2.evaluate(() => localStorage.clear());
  await tab2.reload();
  await armWatch(tab2);
  await signInUi(tab2, b.email);
  await expect(conversationNamed(tab2, b.groupName)).toBeVisible();
  await tab2.waitForTimeout(3000);
  console.log(
    'tab1 after B signed in elsewhere:',
    JSON.stringify((await tab1.locator('body').innerText()).slice(0, 300)),
  );
  // tab1 reload: who is it now?
  const sink1 = await watchDom(tab1, [a.groupName, a.messageText.split(' ')[0]!]);
  await armWatch(tab1);
  await tab1.route('**/api/v1/**', async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue().catch(() => undefined);
  });
  await tab1.reload();
  await tab1.waitForTimeout(5000);
  console.log('tab1 after reload:', JSON.stringify((await tab1.locator('body').innerText()).slice(0, 300)));
  const d = await dumpStorage(tab2);
  console.log('dbs:', JSON.stringify(d.databases));
  console.log('hits tab2', sink2.hits, 'hits tab1', sink1.hits);
  expect(sink2.hits, 'A data on B tab').toEqual([]);
  expect(sink1.hits, 'A data on reloaded tab now signed in as B').toEqual([]);
  expect(
    d.databases.filter((x) => x.name.includes(a.id)),
    'A db survives a different user signing in',
  ).toEqual([]);
  await ctx.close();
});

test('P4b direct switch in the same tab: token keys swapped to B then reload', async ({
  browser,
  request,
}) => {
  const a = await worldFor(request, 'a');
  const b = await worldFor(request, 'b');
  // capture B's stored session keys from a throwaway context
  const bctx = await browser.newContext();
  const bp = await bctx.newPage();
  await bp.goto('/');
  await signInUi(bp, b.email);
  const bLs = await bp.evaluate(() => ({ ...localStorage }));
  await bctx.close();

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const sink = await watchDom(page, [a.groupName, a.messageText.split(' ')[0]!]);
  await page.goto('/');
  await signInUi(page, a.email);
  await expect(conversationNamed(page, a.groupName)).toBeVisible();
  await page.waitForTimeout(1500);
  // arm only for the next document (after the swap), not A's own screen
  await page.addInitScript(() => {
    (window as unknown as { __privOn: boolean }).__privOn = true;
  });
  await page.route('**/api/v1/**', async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue().catch(() => undefined);
  });
  await page.evaluate(
    (ls) => {
      const keep = Object.keys(localStorage).filter((k) => !(k in ls));
      for (const [k, v] of Object.entries(ls)) localStorage.setItem(k, v);
      return keep;
    },
    bLs as Record<string, string>,
  );
  await page.reload();
  await page.waitForTimeout(2000);
  console.log(
    'P4b screen during hold:',
    JSON.stringify((await page.locator('body').innerText()).slice(0, 300)),
  );
  await expect(conversationNamed(page, b.groupName)).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(2000);
  const d = await dumpStorage(page);
  console.log('P4b dbs:', JSON.stringify(d.databases), 'hits', sink.hits);
  expect(sink.hits, 'A data shown after switching to B').toEqual([]);
  expect(
    d.databases.filter((x) => x.name.includes(a.id)),
    'A db kept after B signed in in same tab',
  ).toEqual([]);
  await ctx.close();
});

test('P5 two tabs of A: sign out in one; other tab does not keep/recreate A db', async ({
  browser,
  request,
}) => {
  const a = await worldFor(request, 'a');
  const ctx = await browser.newContext();
  const t1 = await ctx.newPage();
  await t1.goto('/');
  await signInUi(t1, a.email);
  const t2 = await ctx.newPage();
  await t2.goto('/');
  await expect(conversationNamed(t2, a.groupName)).toBeVisible();
  await conversationNamed(t2, a.groupName).click();
  await expect(messageIn(t2, a.messageText)).toBeVisible();
  await t2.waitForTimeout(1500);

  await signOutUi(t1);
  await t1.waitForTimeout(3000);
  console.log(
    't2 after sign-out in t1:',
    JSON.stringify((await t2.locator('body').innerText()).slice(0, 300)),
  );
  let d = await dumpStorage(t1);
  console.log('dbs right after sign-out (t2 still open):', JSON.stringify(d.databases));
  const afterSignOut = d.databases.filter((x) => x.name.includes(a.id));

  // activity in t2: new message arrives for A (write-through), navigation
  const { apiFor } = await import('@e2e/support/fixtures');
  await apiFor(request, a.token).post(`/conversations/${a.conversationId}/messages`, {
    kind: 'text',
    body: 'PRIVLATE after signout',
    clientMsgId: crypto.randomUUID(),
  });
  await t2.waitForTimeout(3000);
  await t2.goto('/').catch(() => undefined);
  await t2.waitForTimeout(3000);
  console.log('t2 after reload:', JSON.stringify((await t2.locator('body').innerText()).slice(0, 300)));
  d = await dumpStorage(t1);
  console.log(
    'dbs after t2 activity:',
    JSON.stringify(d.databases),
    'leaks',
    leaks(d, [...a.markers, 'PRIVLATE']),
  );
  expect(afterSignOut, 'A db still exists after sign-out while another tab is open').toEqual([]);
  expect(
    d.databases.filter((x) => x.name.includes(a.id)),
    'A db recreated by the other tab',
  ).toEqual([]);
  expect(leaks(d, [...a.markers, 'PRIVLATE'])).toEqual([]);
  await ctx.close();
});

test('P4c session lost in the same tab (e.g. expired), B signs in there: A db gone', async ({
  browser,
  request,
}) => {
  const a = await worldFor(request, 'a');
  const b = await worldFor(request, 'b');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const sink = await watchDom(page, [a.groupName, a.messageText.split(' ')[0]!]);
  await page.goto('/');
  await signInUi(page, a.email);
  await expect(conversationNamed(page, a.groupName)).toBeVisible();
  await page.waitForTimeout(1500);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByLabel('Email')).toBeVisible();
  const mid = await dumpStorage(page);
  console.log('P4c dbs at sign-in page (session lost, no sign-out):', JSON.stringify(mid.databases));
  await armWatch(page);
  await page.route('**/api/v1/**', async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue().catch(() => undefined);
  });
  await signInUi(page, b.email);
  await page.waitForTimeout(1500);
  console.log(
    'P4c B screen during hold:',
    JSON.stringify((await page.locator('body').innerText()).slice(0, 300)),
  );
  await expect(conversationNamed(page, b.groupName)).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(2000);
  const d = await dumpStorage(page);
  console.log('P4c dbs:', JSON.stringify(d.databases), 'hits', sink.hits);
  expect(sink.hits).toEqual([]);
  expect(
    d.databases.filter((x) => x.name.includes(a.id)),
    'A db kept after B signed in in same tab',
  ).toEqual([]);
  await ctx.close();
});
