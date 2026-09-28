import { expect, test } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import { befriend, drawer, fresh, groupByApi, openThread, pageFor, shot } from '@e2e/qa/r11-groups-support';

/** FR-2.5 "told why": the owner of a 2+ member group must never be told they are the only member, even while loading. */
test('C-drawer-loading: opening info never claims "Members · 0" / "only member" for a group that has members', async ({
  browser,
  request,
}) => {
  const id = runId();
  const owner = await fresh(request, `Opal ${id.slice(-4)}`);
  const m = await fresh(request, `Moe ${id.slice(-4)}`);
  await befriend(owner, m);
  const conv = await groupByApi(owner, `qa11 load ${id}`, [m]);
  const page = await pageFor(browser, owner);
  // slow the members read so the loading state is observable
  await page.route(new RegExp(`/api/v1/conversations/${conv}/members`), async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await openThread(page, conv);
  await page.getByRole('link', { name: 'Conversation info' }).click();
  await expect(drawer(page)).toBeVisible();
  await page.waitForTimeout(300);
  const during = await drawer(page).innerText();
  await shot(page, 'drawer-loading');
  console.log(`[C-drawer-loading] during load: ${JSON.stringify(during.slice(-300))}`);
  await expect(drawer(page).getByRole('heading', { name: /Members · 2/ })).toBeVisible({ timeout: 10_000 });
  expect(during, 'no "only member" claim while loading').not.toContain('You are the only member');
  expect(during, 'no "Members · 0" while loading').not.toMatch(/Members · 0/);
});
