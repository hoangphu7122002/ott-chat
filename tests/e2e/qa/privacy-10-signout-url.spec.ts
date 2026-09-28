import { test, expect } from '@playwright/test';
import { messageIn } from '@e2e/support/fixtures';
import { worldFor, signInUi, signOutUi } from '@e2e/qa/privacy-support';
import { conversationNamed, screenText } from '@e2e/qa/ui-support';

/** Q-8: sign-out leaves A's conversation URL; Back must not return to it; B lands on /. */
test('P13 sign-out from /c/<A>: URL is /, Back stays off A, B lands on /', async ({ browser, request }) => {
  const a = await worldFor(request, 'url');
  const b = await worldFor(request, 'urlb');
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await signInUi(page, a.email);
  await conversationNamed(page, a.groupName).click();
  await expect(page).toHaveURL(new RegExp(`/c/${a.conversationId}`));
  await expect(messageIn(page, a.messageText)).toBeVisible();
  await signOutUi(page);
  // The address bar settles a moment *after* the sign-in form appears: Q-8's
  // replace is registered through `useOnSessionEnd` and runs asynchronously, so
  // reading `page.url()` the instant the form is visible catches the location
  // the session ended on (~300ms measured). The requirement is where it ends
  // up, so this waits for it rather than sampling one frame of the transition.
  const settled = Date.now();
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 5000 }).toBe('/');
  const afterSignOut = page.url();
  const settleMs = Date.now() - settled;
  await page.goBack().catch(() => undefined);
  await page.waitForTimeout(800);
  const afterBack = page.url();
  const backScreen = (await page.locator('body').innerText()).slice(0, 120);
  await page.goto('/');
  await signInUi(page, b.email);
  await page.waitForTimeout(800);
  const bUrl = page.url();
  const bScreen = (await screenText(page)).slice(0, 400);
  console.log(
    `[P13] afterSignOut=${afterSignOut} (settled in ${settleMs}ms) afterBack=${afterBack} backScreen=${JSON.stringify(backScreen)} bUrl=${bUrl} bScreen=${JSON.stringify(bScreen)}`,
  );
  expect(new URL(afterSignOut).pathname).toBe('/');
  expect(backScreen).not.toContain(a.messageText);
  expect(new URL(bUrl).pathname).toBe('/');
  expect(bScreen).not.toMatch(/not a member/i);
  // `afterBack` is asserted separately, below: it is a defect in the app, not
  // in this spec, and folding it in here would take the four assertions above
  // down with it.
});

/**
 * ### Q-12 — Q-8 was one Back press from being undone (T30), fixed
 *
 * `leaveEndedSessionLocation` replaces only the entry the session ended on,
 * and Sign out lives on `/profile`, so `/c/<A's conversation>` was still the
 * entry underneath it. Measured before the fix: `/` → `/c/A` → Profile → Sign
 * out → `/`, history length 4, and **one Back returned to `/c/A`**.
 *
 * Fixed in `clients/web` (Q-12, fix (b)): every `/c/<id>` is tagged with who
 * opened it (`routes/historyOwners.ts`), every tag is removed when the session
 * ends, and a Back or Forward onto a `/c/<id>` with no tag, or someone else's,
 * is replaced with `/`. `signOutUi`'s
 * `page.goto('/profile')` makes the Back here a cross-document traversal, the
 * harder of the two cases.
 */
test('P13c sign-out from /c/<A> via /profile: Back must not return to A URL', async ({
  browser,
  request,
}) => {
  const a = await worldFor(request, 'urlback');
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await signInUi(page, a.email);
  await conversationNamed(page, a.groupName).click();
  await expect(page).toHaveURL(new RegExp(`/c/${a.conversationId}`));
  await expect(messageIn(page, a.messageText)).toBeVisible();
  await signOutUi(page);
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 5000 }).toBe('/');
  await page.goBack().catch(() => undefined);
  await page.waitForTimeout(800);
  console.log(`[P13c] afterBack=${page.url()}`);
  expect(page.url()).not.toContain(a.conversationId);
});

test('P13b B signs in right after sign-out without navigating: lands on /', async ({ browser, request }) => {
  const a = await worldFor(request, 'url2');
  const b = await worldFor(request, 'url2b');
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await signInUi(page, a.email);
  await conversationNamed(page, a.groupName).click();
  await expect(messageIn(page, a.messageText)).toBeVisible();
  await signOutUi(page);
  await signInUi(page, b.email);
  await page.waitForTimeout(800);
  console.log(`[P13b] bUrl=${page.url()} screen=${JSON.stringify((await screenText(page)).slice(0, 300))}`);
  expect(new URL(page.url()).pathname).toBe('/');
  await expect(conversationNamed(page, b.groupName)).toBeVisible();
});
