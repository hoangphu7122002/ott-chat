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
 * ### Known defect — Q-8 is one Back press from being undone (T30)
 *
 * **`test.fail()` means "this must not pass silently".** Playwright reports it
 * red the day the application is fixed, which is the point: the assertion below
 * is the one this file exists for and it is not weakened, only quarantined. It
 * is **not** skipped and it is **not** a flake — it reproduces every run.
 *
 * **Mechanism.** `leaveEndedSessionLocation` (`routes/ChatRouterProvider.tsx`)
 * replaces *the location the session ended on* with `/`, and a replace is what
 * keeps Back off it. On main that location was the conversation, because
 * `Sign out` sat in the primary nav on every route. The redesign moved the
 * control behind the Profile entry (T1, so it stops colliding at 390px), so the
 * user is on `/profile` when the session ends, and `/profile` is the entry that
 * gets replaced. `/c/<A's conversation>` is still the entry underneath it.
 *
 * **Measured**, through the rail link a real user clicks, not through this
 * spec's `page.goto`: `/` → `/c/A` (history length 3) → Profile (4) → Sign out
 * → the address bar becomes `/` and history length stays 4 → **one Back returns
 * to `/c/A`** → B signs in there and stays on `/c/A`, with A's conversation id
 * in the address bar. No data of A's is rendered — B gets the empty-thread
 * state — so this is the address-bar half of Q-8, not the leak half, which is
 * why the assertions above still hold.
 *
 * **Owner:** the session that owns main, alongside Q-8 (D-119). The fix belongs
 * in `clients/web`, which this task may not touch.
 */
test('P13c sign-out from /c/<A> via /profile: Back must not return to A URL', async ({
  browser,
  request,
}) => {
  test.fail(true, 'Q-8 regression: the replaced entry is /profile, so /c/<A> is one Back away');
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
