import { test, expect } from '@playwright/test';
import { worldFor, signInUi, signOutUi } from '@e2e/qa/privacy-support';

/** Q-8: sign-out leaves A's conversation URL; Back must not return to it; B lands on /. */
test('P13 sign-out from /c/<A>: URL is /, Back stays off A, B lands on /', async ({ browser, request }) => {
  const a = await worldFor(request, 'url');
  const b = await worldFor(request, 'urlb');
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await signInUi(page, a.email);
  await page.getByText(a.groupName).click();
  await expect(page).toHaveURL(new RegExp(`/c/${a.conversationId}`));
  await expect(page.getByText(a.messageText)).toBeVisible();
  await signOutUi(page);
  const afterSignOut = page.url();
  await page.goBack().catch(() => undefined);
  await page.waitForTimeout(800);
  const afterBack = page.url();
  const backScreen = (await page.locator('body').innerText()).slice(0, 120);
  await page.goto('/');
  await signInUi(page, b.email);
  await page.waitForTimeout(800);
  const bUrl = page.url();
  const bScreen = (await page.locator('main').innerText()).slice(0, 120);
  console.log(
    `[P13] afterSignOut=${afterSignOut} afterBack=${afterBack} backScreen=${JSON.stringify(backScreen)} bUrl=${bUrl} bScreen=${JSON.stringify(bScreen)}`,
  );
  expect(new URL(afterSignOut).pathname).toBe('/');
  expect(afterBack).not.toContain(a.conversationId);
  expect(backScreen).not.toContain(a.messageText);
  expect(new URL(bUrl).pathname).toBe('/');
  expect(bScreen).not.toMatch(/not a member/i);
});

test('P13b B signs in right after sign-out without navigating: lands on /', async ({ browser, request }) => {
  const a = await worldFor(request, 'url2');
  const b = await worldFor(request, 'url2b');
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await signInUi(page, a.email);
  await page.getByText(a.groupName).click();
  await expect(page.getByText(a.messageText)).toBeVisible();
  await signOutUi(page);
  await signInUi(page, b.email);
  await page.waitForTimeout(800);
  console.log(
    `[P13b] bUrl=${page.url()} main=${JSON.stringify((await page.locator('main').innerText()).slice(0, 100))}`,
  );
  expect(new URL(page.url()).pathname).toBe('/');
  await expect(page.getByText(b.groupName)).toBeVisible();
});
