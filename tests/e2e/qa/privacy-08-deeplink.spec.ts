import { test, expect } from '@playwright/test';
import { apiFor, PASSWORD } from '@e2e/support/fixtures';
import { worldFor } from '@e2e/qa/privacy-support';

/** stats-04:52 shape (FR-1.2 sign in from a deep link), fresh user: does the conversation render, and when? */
test('P11 deep link while signed out → sign in → conversation renders', async ({ browser, request }) => {
  const a = await worldFor(request, 'dl');
  void apiFor;
  const page = await (await browser.newContext()).newPage();
  await page.goto(`/c/${a.conversationId}`);
  await expect(page.getByLabel('Password')).toBeVisible();
  await page.getByLabel('Email').fill(a.email);
  await page.getByLabel('Password').fill(PASSWORD);
  const reqs: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/')) reqs.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  const t0 = Date.now();
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  let at = -1;
  while (Date.now() - t0 < 10000) {
    if ((await page.getByText(a.messageText).count()) > 0) {
      at = Date.now() - t0;
      break;
    }
    await page.waitForTimeout(100);
  }
  const main = (await page.locator('main').innerText()).slice(0, 200);
  console.log(
    `[P11] rendered at ${at}ms url=${page.url()} main=${JSON.stringify(main)} api=${JSON.stringify(reqs)}`,
  );
  expect(at, 'deep-linked conversation never rendered after sign-in').toBeGreaterThanOrEqual(0);
});
