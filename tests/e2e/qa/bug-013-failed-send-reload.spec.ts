import { expect, test } from '@playwright/test';
import { thread } from '@e2e/support/fixtures';
import { bubble } from './ui-support';
import { befriend, directOf, openAs, person, runLabel } from './bug-support';

/**
 * QA bug sheet — BUG-013: a message whose send failed keeps its "failed" state across a
 * page reload, with a way to retry (or delete) it. It must not turn into a bubble stuck
 * on "Sending…" that nothing is sending.
 *
 * The network is "off" for sending only: every `POST …/messages` is aborted, before and
 * after the reload, so nothing can legitimately deliver the message in between.
 */
test('[BUG-013] a failed message is still failed after reload, not stuck "Sending…"', async ({
  browser,
  request,
}) => {
  test.setTimeout(60_000);
  const a = await person(request, 'b13a');
  const b = await person(request, 'b13b');
  await befriend(a, b);
  const conversationId = await directOf(a, b);
  const text = `will-fail-${runLabel()}`;

  const { page } = await openAs(browser, a.email);
  await page.route('**/api/v1/conversations/*/messages', async (route) => {
    if (route.request().method() === 'POST') await route.abort('failed');
    else await route.continue();
  });
  await page.goto(`/c/${conversationId}`);
  await expect(page.getByPlaceholder('Message')).toBeVisible();

  await page.getByPlaceholder('Message').fill(text);
  await page.getByRole('button', { name: 'Send' }).click();

  // Control: before the reload the bubble says it failed.
  await expect(thread(page).getByText('Failed to send')).toBeVisible({ timeout: 15_000 });

  await page.waitForTimeout(2_000); // let the client persist what it holds before the tab goes away
  await page.reload();
  await expect(page.getByPlaceholder('Message')).toBeVisible();

  // Expected: still a failed message with a way out; never an eternal "Sending…".
  await expect(bubble(page, text), 'the unsent message is still on screen after reload').toBeVisible({
    timeout: 15_000,
  });
  await expect(thread(page).getByText('Failed to send')).toBeVisible({ timeout: 15_000 });
  await expect(thread(page).getByRole('button', { name: 'Retry' })).toBeVisible();
  // Give a (buggy) resend loop time to flip it, then check it did not.
  await page.waitForTimeout(3_000);
  await expect(thread(page).getByText('Sending…')).toHaveCount(0);
});
