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

/** Plan §2 item 4, D-119 §19: sign-out deletes the user's database; the next user sees nothing of the first. */

test('P1 sign-out: A database gone, nothing of A left in IndexedDB/localStorage', async ({
  browser,
  request,
}) => {
  const a = await worldFor(request, 'a');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  await signInUi(page, a.email);
  await expect(conversationNamed(page, a.groupName)).toBeVisible();
  // populate: messages, contacts search (user search), profile, statistics
  await conversationNamed(page, a.groupName).click();
  await expect(messageIn(page, a.messageText)).toBeVisible();
  await page.waitForTimeout(1500); // let chat write-through land before a full navigation
  await page.goto('/contacts');
  await page.getByPlaceholder('Search by name or email').fill('binh');
  // /b[iì]nh/i, not /binh/i: since release #11 (C3, FR-1.5) a search result
  // shows the display name "Bình Trần" only, no longer the email, so the
  // ASCII "binh" is no longer on screen. The same pattern checks the cache.
  const BINH_RE = /b[iì]nh/i;
  await expect(page.locator('li', { hasText: BINH_RE }).first()).toBeVisible();
  await page.goto('/profile');
  await page.goto('/statistics');
  await page.waitForTimeout(1500); // let debounced write-through land

  const before = await dumpStorage(page);
  console.log('BEFORE sign-out databases:', JSON.stringify(before.databases));
  console.log('BEFORE localStorage keys:', Object.keys(before.localStorage));
  const aDb = before.databases.find((d) => d.name.includes(a.id));
  expect(aDb, 'precondition: a per-user database for A exists while signed in').toBeTruthy();
  console.log('BEFORE contents:', JSON.stringify(before.contents).slice(0, 1500));
  expect(leaks(before, [a.groupName]), 'precondition: A data cached').toContain(a.groupName);

  // item: persisted TanStack cache must not contain user search results
  const queryBlob = JSON.stringify(before.contents);
  console.log('BEFORE contains "binh" (user search results)?', BINH_RE.test(queryBlob));
  console.log(
    'BEFORE stores:',
    JSON.stringify(
      Object.fromEntries(
        Object.entries(before.contents).map(([k, v]) => [
          k,
          Object.fromEntries(Object.entries(v).map(([s, x]) => [s, x.keys])),
        ]),
      ),
    ),
  );
  expect(
    BINH_RE.test(queryBlob),
    'persisted cache holds user search results (plan T4: not user search)',
  ).toBe(false);

  await signOutUi(page);
  await page.waitForTimeout(1000);
  const after = await dumpStorage(page);
  console.log('AFTER sign-out databases:', JSON.stringify(after.databases));
  console.log('AFTER localStorage:', JSON.stringify(after.localStorage).slice(0, 2000));
  console.log('AFTER sessionStorage:', JSON.stringify(after.sessionStorage).slice(0, 1000));
  console.log('AFTER contents:', JSON.stringify(after.contents).slice(0, 2000));
  expect(
    after.databases.map((d) => d.name).filter((n) => n.includes(a.id)),
    'A database still listed',
  ).toEqual([]);
  expect(leaks(after, a.markers), 'A markers still stored somewhere').toEqual([]);

  // reload the sign-in page: must not recreate A's db
  await page.reload();
  await page.waitForTimeout(1000);
  const afterReload = await dumpStorage(page);
  console.log('AFTER reload databases:', JSON.stringify(afterReload.databases));
  expect(leaks(afterReload, a.markers)).toEqual([]);
  await ctx.close();
});

test('P2 next user: B never sees A data, even while B network is held', async ({ browser, request }) => {
  const a = await worldFor(request, 'a');
  const b = await worldFor(request, 'b');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const sink = await watchDom(page, [a.groupName, a.messageText.split(' ')[0]!]);
  await page.goto('/');
  await signInUi(page, a.email);
  await conversationNamed(page, a.groupName).click();
  await expect(messageIn(page, a.messageText)).toBeVisible();
  await page.waitForTimeout(1500);
  console.log('URL before sign-out:', page.url());
  await signOutUi(page);
  console.log('URL after sign-out:', page.url());

  // hold every B API call for 4s
  let held = 0;
  await page.route('**/api/v1/**', async (route) => {
    held++;
    await new Promise((r) => setTimeout(r, 4000));
    await route.continue().catch(() => undefined);
  });
  await armWatch(page);
  const t0 = Date.now();
  await signInUi(page, b.email, false);
  await page.waitForTimeout(2500); // inside the hold window
  const loadingText = (await page.locator('body').innerText()).slice(0, 400);
  console.log(
    'B screen during hold:',
    JSON.stringify(loadingText),
    'URL',
    page.url(),
    'hits so far',
    sink.hits,
  );
  await page.waitForTimeout(3000);
  console.log(
    'B screen after hold:',
    JSON.stringify((await page.locator('body').innerText()).slice(0, 400)),
    'URL',
    page.url(),
  );
  if (page.url().includes('/c/')) await page.getByRole('link', { name: 'Chats' }).click();
  await expect(conversationNamed(page, b.groupName)).toBeVisible({ timeout: 20000 });
  // also open B's conversation and go to / again
  await conversationNamed(page, b.groupName).click();
  await expect(messageIn(page, b.messageText)).toBeVisible({ timeout: 20000 });
  await page.goto('/');
  await page.waitForTimeout(5000);
  console.log('held requests', held, 'elapsed', Date.now() - t0, 'hits', sink.hits);
  expect(sink.hits, 'A data shown on B screen').toEqual([]);
  const dump = await dumpStorage(page);
  console.log('B session databases:', JSON.stringify(dump.databases));
  expect(leaks(dump, a.markers), 'A data in storage during B session').toEqual([]);
  await ctx.close();
});

test('P2b next user via reload: B signs in, reloads with network held — no A data', async ({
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
  await signOutUi(page);
  await armWatch(page);
  await signInUi(page, b.email);
  await expect(conversationNamed(page, b.groupName)).toBeVisible();
  await page.waitForTimeout(1500);
  await page.route('**/api/v1/**', async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue().catch(() => undefined);
  });
  await page.reload();
  await page.waitForTimeout(2000);
  console.log(
    'B after reload (held):',
    JSON.stringify((await page.locator('body').innerText()).slice(0, 300)),
  );
  await page.waitForTimeout(3000);
  expect(sink.hits).toEqual([]);
  await ctx.close();
});
