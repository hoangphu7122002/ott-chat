import { expect, test } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import { befriend, drawer, fresh, groupByApi, pageFor, shot } from '@e2e/qa/r11-groups-support';

/** FR-2.3–2.7: owner sees the admin entry points; a member sees none; everyone can leave; owner is told why not. */
test('C-roles: owner sees add/remove/rename/photo/make-owner; member sees none; owner leave blocked with reason', async ({
  browser,
  request,
}) => {
  const id = runId();
  const owner = await fresh(request, `Olga ${id.slice(-4)}`);
  const m1 = await fresh(request, `Minh ${id.slice(-4)}`);
  const m2 = await fresh(request, `Mai ${id.slice(-4)}`);
  await befriend(owner, m1);
  await befriend(owner, m2);
  const conv = await groupByApi(owner, `qa11 roles ${id}`, [m1, m2]);

  // ---- owner --------------------------------------------------------------
  const po = await pageFor(browser, owner);
  await po.goto(`/c/${conv}/info`);
  const d = drawer(po);
  await expect(d.getByRole('heading', { name: /Members · 3/ })).toBeVisible({ timeout: 10_000 });
  await expect(d.getByRole('button', { name: 'Add members' })).toBeVisible();
  await expect(d.getByRole('button', { name: 'Rename group' })).toBeVisible();
  await expect(d.getByRole('button', { name: 'Change photo' }), 'group avatar entry point').toBeVisible();
  await expect(d.getByRole('button', { name: `Options for ${m1.name}` })).toBeVisible();
  await expect(d.getByRole('button', { name: `Options for ${m2.name}` })).toBeVisible();
  await expect(
    d.getByRole('button', { name: /Options for (You|Olga)/ }),
    'no options on own row',
  ).toHaveCount(0);
  await d.getByRole('button', { name: `Options for ${m1.name}` }).click();
  const menu = po.getByRole('dialog');
  await expect(menu.getByRole('button', { name: 'Remove from group' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Make owner' })).toBeVisible();
  await po.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(po, 'Escape on a sheet closes only the sheet').toHaveURL(new RegExp(`/c/${conv}/info$`));

  const leave = d.getByRole('button', { name: 'Leave group' });
  await expect(leave).toBeVisible();
  await expect(leave, 'owner cannot leave before transfer').toBeDisabled();
  await expect(
    d.getByText('You own this group. Make someone else the owner before you leave.'),
  ).toBeVisible();
  await expect(leave).toHaveAccessibleDescription(/Make someone else the owner/);
  await shot(po, 'roles-owner');

  // ---- member -------------------------------------------------------------
  const pm = await pageFor(browser, m1);
  await pm.goto(`/c/${conv}/info`);
  const dm = drawer(pm);
  await expect(dm.getByRole('heading', { name: /Members · 3/ })).toBeVisible({ timeout: 10_000 });
  await expect(dm.getByText('Owner', { exact: true }), 'owner badge shown').toBeVisible();
  await expect(dm.getByRole('button', { name: 'Add members' })).toHaveCount(0);
  await expect(dm.getByRole('button', { name: 'Rename group' })).toHaveCount(0);
  await expect(dm.getByRole('button', { name: 'Change photo' })).toHaveCount(0);
  await expect(dm.getByRole('button', { name: /^Options for / })).toHaveCount(0);
  await expect(dm.getByRole('button', { name: 'Remove photo' })).toHaveCount(0);
  await expect(dm.getByRole('button', { name: 'Leave group' })).toBeEnabled();
  await shot(pm, 'roles-member');

  // Member authz probe: the admin APIs refuse a Member (FR-2.7).
  expect(
    await m1.api.status('post', `/conversations/${conv}/members`, { userId: owner.id }),
  ).toBeGreaterThanOrEqual(400);
  const renameStatus = (
    await request.patch(`/api/v1/conversations/${conv}`, {
      headers: { Authorization: `Bearer ${m1.token}` },
      data: { name: 'hijack' },
    })
  ).status();
  expect(renameStatus).toBe(403);
  expect(await m1.api.status('delete', `/conversations/${conv}/members/${m2.id}`)).toBe(403);
  expect(await m1.api.status('post', `/conversations/${conv}/owner`, { userId: m1.id })).toBe(403);
  // Owner leave refused server-side too
  expect(
    await owner.api.status('delete', `/conversations/${conv}/members/${owner.id}`),
  ).toBeGreaterThanOrEqual(400);

  // ---- member leaves from the UI -------------------------------------------
  await dm.getByRole('button', { name: 'Leave group' }).click();
  const confirm = pm.getByRole('dialog');
  await expect(confirm).toContainText('Leave this group?');
  await confirm
    .getByRole('button', { name: /Leave group|Confirm/ })
    .last()
    .click();
  await expect(pm).toHaveURL(/\/$/, { timeout: 10_000 });
  await expect(
    pm.getByRole('navigation', { name: 'Conversations' }).getByText(`qa11 roles ${id}`, { exact: true }),
  ).toHaveCount(0);
});

test('C-roles-transfer: owner makes a member owner from the UI; roles swap in both UIs; old owner can now leave', async ({
  browser,
  request,
}) => {
  const id = runId();
  const owner = await fresh(request, `Oscar ${id.slice(-4)}`);
  const m1 = await fresh(request, `Nam ${id.slice(-4)}`);
  await befriend(owner, m1);
  const conv = await groupByApi(owner, `qa11 xfer ${id}`, [m1]);

  const po = await pageFor(browser, owner);
  await po.goto(`/c/${conv}/info`);
  const d = drawer(po);
  await d.getByRole('button', { name: `Options for ${m1.name}` }).click();
  await po.getByRole('dialog').getByRole('button', { name: 'Make owner' }).click();
  const confirm = po.getByRole('dialog');
  await expect(confirm).toContainText(`Make ${m1.name} the owner?`);
  await confirm
    .getByRole('button', { name: /Make owner|Confirm/ })
    .last()
    .click();
  await expect(d.getByRole('button', { name: 'Add members' })).toHaveCount(0, { timeout: 10_000 });
  await expect(d.getByRole('button', { name: 'Rename group' })).toHaveCount(0);
  await expect(d.getByRole('button', { name: 'Leave group' })).toBeEnabled();

  const pm = await pageFor(browser, m1);
  await pm.goto(`/c/${conv}/info`);
  const dm = drawer(pm);
  await expect(dm.getByRole('button', { name: 'Add members' })).toBeVisible({ timeout: 10_000 });
  await expect(dm.getByRole('button', { name: 'Rename group' })).toBeVisible();
  await expect(dm.getByRole('button', { name: 'Leave group' })).toBeDisabled();
  await shot(pm, 'roles-after-transfer');
});
