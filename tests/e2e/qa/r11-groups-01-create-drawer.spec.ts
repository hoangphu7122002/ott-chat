import { expect, test } from '@playwright/test';
import type { APIRequestContext, Browser } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import {
  befriend,
  conversationList,
  drawer,
  fresh,
  groupByApi,
  openThread,
  pageFor,
  shot,
  systemRows,
} from '@e2e/qa/r11-groups-support';

/** Plan §3 item 1 / FR-2.1: create a group from the UI (name + friends) → lands in its thread. */
test('C-create: New group, name + two friends → lands in the new thread', async ({ browser, request }) => {
  const id = runId();
  const owner = await fresh(request, `Owner ${id.slice(-4)}`);
  const a = await fresh(request, `Alice ${id.slice(-4)}`);
  const b = await fresh(request, `Bob ${id.slice(-4)}`);
  const stranger = await fresh(request, `Stranger ${id.slice(-4)}`);
  await befriend(owner, a);
  await befriend(b, owner);
  // pending only — must NOT be offered (D-120)
  await owner.api.post('/friend-requests', { userId: stranger.id });

  const page = await pageFor(browser, owner);
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const name = `qa11 create ${id}`;
  await dialog.getByLabel('Group name').fill(name);
  await expect(dialog.getByText(a.name)).toBeVisible();
  await expect(dialog.getByText(b.name)).toBeVisible();
  await expect(dialog.getByText(stranger.name), 'pending request is not a friend').toHaveCount(0);
  await dialog.getByRole('checkbox', { name: a.name }).check();
  await dialog.getByRole('checkbox', { name: b.name }).check();
  await shot(page, 'create-dialog');
  await dialog.getByRole('button', { name: 'Create group' }).click();

  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/, { timeout: 10_000 });
  const conv = page.url().split('/c/')[1]!;
  await expect(
    page.getByRole('region', { name: 'Conversation' }).getByRole('heading', { name }),
  ).toBeVisible();
  await shot(page, 'create-landed');

  const members = (await owner.api.get(`/conversations/${conv}/members`)) as { items: { userId: string }[] };
  expect(members.items.map((m) => m.userId).sort()).toEqual([owner.id, a.id, b.id].sort());

  // A friend sees it in the list, with a "created" line in the thread.
  const pa = await pageFor(browser, a);
  await expect(conversationList(pa).getByText(name, { exact: true })).toBeVisible({ timeout: 10_000 });
  await openThread(pa, conv);
  await expect(systemRows(pa).first()).toContainText(`${owner.name} created the group “${name}”`);
});

async function world(browser: Browser, request: APIRequestContext, width: number) {
  const id = runId();
  const owner = await fresh(request, `Own ${id.slice(-4)}`);
  const a = await fresh(request, `Ann ${id.slice(-4)}`);
  await befriend(owner, a);
  const conv = await groupByApi(owner, `qa11 drawer ${id}`, [a]);
  const page = await pageFor(browser, owner, { width, height: 800 });
  return { page, conv };
}

/** Plan §5: ≥768 a 360px drawer over the thread, list untouched; route, reload, Back/Escape. */
test('C-drawer-wide: 1280px — 360px right drawer over the thread, list untouched, deep link/reload, Escape/Back', async ({
  browser,
  request,
}) => {
  const { page, conv } = await world(browser, request, 1280);
  await openThread(page, conv);
  const listBefore = await conversationList(page).boundingBox();
  const threadBox = await page.getByRole('region', { name: 'Conversation' }).boundingBox();

  await page.getByRole('link', { name: 'Conversation info' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${conv}/info$`));
  await expect(drawer(page)).toBeVisible();
  const d = (await drawer(page).boundingBox())!;
  const listAfter = await conversationList(page).boundingBox();
  await shot(page, 'drawer-1280');
  expect(Math.abs(d.width - 360), `drawer width ${d.width}`).toBeLessThanOrEqual(4);
  expect(
    Math.abs(d.x + d.width - (threadBox!.x + threadBox!.width)),
    'drawer flush right',
  ).toBeLessThanOrEqual(4);
  expect(d.x, 'drawer over the thread, not the list').toBeGreaterThanOrEqual(threadBox!.x - 1);
  expect(listAfter, 'list pane untouched').toEqual(listBefore);
  await expect(page.getByTestId('thread-scroll'), 'thread still mounted behind').toBeAttached();

  // deep link + reload
  await page.reload();
  await expect(drawer(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/c/${conv}/info$`));

  // Escape closes
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`/c/${conv}$`));
  await expect(drawer(page)).toHaveCount(0);

  // header Back button closes
  await page.goto(`/c/${conv}/info`);
  await expect(drawer(page)).toBeVisible();
  await page.getByRole('button', { name: 'Back to the conversation' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${conv}$`));
  await expect(drawer(page)).toHaveCount(0);

  // browser Back closes
  await page.getByRole('link', { name: 'Conversation info' }).click();
  await expect(drawer(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/c/${conv}$`));
  await expect(drawer(page)).toHaveCount(0);
});

test('C-drawer-narrow: 390px — info is full screen; reload keeps it; Back closes', async ({
  browser,
  request,
}) => {
  const { page, conv } = await world(browser, request, 390);
  await openThread(page, conv);
  await page.getByRole('link', { name: 'Conversation info' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${conv}/info$`));
  const d = (await drawer(page).boundingBox())!;
  await shot(page, 'drawer-390');
  expect(d.width, 'full width').toBeGreaterThanOrEqual(388);
  expect(d.x).toBeLessThanOrEqual(1);
  expect(d.height, 'full height-ish').toBeGreaterThanOrEqual(700);
  await page.reload();
  await expect(drawer(page)).toBeVisible();
  await page.getByRole('button', { name: 'Back to the conversation' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${conv}$`));
  await expect(drawer(page)).toHaveCount(0);
});

test('C-drawer-768: exactly 768px uses the drawer (≥768), not full screen', async ({ browser, request }) => {
  const { page, conv } = await world(browser, request, 768);
  await page.goto(`/c/${conv}/info`);
  await expect(drawer(page)).toBeVisible();
  const d = (await drawer(page).boundingBox())!;
  await shot(page, 'drawer-768');
  expect(Math.abs(d.width - 360), `drawer width ${d.width}`).toBeLessThanOrEqual(4);
  await expect(conversationList(page)).toBeVisible();
});
