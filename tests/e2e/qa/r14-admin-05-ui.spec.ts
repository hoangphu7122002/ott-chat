import { test, expect } from '@playwright/test';
import {
  adminSettled,
  adminSignIn,
  dropAdmins,
  freshAccount,
  freshAdmin,
  navItem,
} from '@e2e/qa/r13-admin-support';
import { groupWith } from '@e2e/support/fixtures';
import {
  auditFor,
  dropAudit,
  dropMessages,
  passwordGrant,
  rid,
  seedModeration,
  seedSenderRetracted,
  setDisplayName,
} from '@e2e/qa/r14-admin-support';

/** Plan §2 item 5 (UI): Accounts and Moderation end to end in the admin app. */

const admins: string[] = [];
const targets: string[] = [];
const msgs: string[] = [];
test.afterAll(() => {
  dropAdmins(admins);
  dropAudit(targets);
  dropMessages(msgs);
});

test('UI: Accounts search (accents ignored), cancel, lock with reason, unlock, audit', async ({
  browser,
  request,
}) => {
  const id = rid();
  const a = await freshAdmin(request, `r14a${id}`);
  const u = await freshAccount(request, `r14u${id}`);
  admins.push(a.id);
  targets.push(u.id);
  const name = `Trần Văn Hùng ${id}`;
  setDisplayName(u.id, name);
  const reason = `ui reason ${id}`;

  const page = await (await browser.newContext()).newPage();
  await adminSignIn(page, a.email);
  await adminSettled(page);
  await expect(navItem(page, /^moderation$/i)).toBeVisible();
  await navItem(page, /^accounts$/i).click();
  const search = page.getByPlaceholder('Search by name or email');
  await expect(search).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: u.email });

  await search.fill(`tran van hung ${id}`);
  await expect(row).toBeVisible({ timeout: 15000 });
  await expect(row.getByText('Active', { exact: true })).toBeVisible();

  // Cancel does nothing.
  await row.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: `Lock ${name}?` })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(auditFor(u.id)).toEqual([]);
  expect((await passwordGrant(request, u.email)).status).toBe(200);

  // Lock with a reason.
  await row.getByRole('button', { name: 'Lock', exact: true }).click();
  await page.getByLabel('Reason (optional)').fill(reason);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText(`Locked: ${name}`)).toBeVisible({ timeout: 10000 });
  await expect(row.getByText(/^Locked until /)).toBeVisible({ timeout: 10000 });
  await expect(row.getByRole('button', { name: 'Unlock', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Lock', exact: true })).toHaveCount(0);
  expect((await passwordGrant(request, u.email)).status).toBeGreaterThanOrEqual(400);
  expect(auditFor(u.id).map((r) => [r[0], r[1], r[3]])).toEqual([
    [expect.stringMatching(/^lock/i), a.id, reason],
  ]);

  // Unlock.
  await row.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: `Unlock ${name}?` })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText(`Unlocked: ${name}`)).toBeVisible({ timeout: 10000 });
  await expect(row.getByText('Active', { exact: true })).toBeVisible();
  expect((await passwordGrant(request, u.email)).status).toBe(200);
  expect(auditFor(u.id)).toHaveLength(2);
});

test('UI: Accounts Load more pages without repeating a row', async ({ browser, request }) => {
  const id = rid();
  const a = await freshAdmin(request, `r14a${id}`);
  admins.push(a.id);
  const page = await (await browser.newContext()).newPage();
  await adminSignIn(page, a.email);
  await adminSettled(page);
  await navItem(page, /^accounts$/i).click();
  await expect(page.getByRole('row').nth(1)).toBeVisible({ timeout: 15000 });
  const more = page.getByRole('button', { name: 'Load more', exact: true });
  if ((await more.count()) === 0)
    test.info().annotations.push({ type: 'note', description: 'fewer than one page of accounts' });
  else {
    const before = await page.getByRole('row').count();
    await more.click();
    await expect.poll(async () => page.getByRole('row').count(), { timeout: 10000 }).toBeGreaterThan(before);
    const emails = await page.getByRole('row').locator('td:nth-child(2)').allInnerTexts();
    expect(new Set(emails).size, 'no duplicate rows').toBe(emails.length);
  }
});

test('UI: Moderation log shows reasons and original text, Direct message, Load more, no sender-retracted', async ({
  browser,
  request,
}) => {
  test.setTimeout(120000);
  const id = rid();
  const tag = `UIMOD${id}`;
  const a = await freshAdmin(request, `r14a${id}`);
  const sender = await freshAccount(request, `r14m${id}`);
  admins.push(a.id);
  const cid = await groupWith(sender.api, `r14ui${id}`, []);
  const dm = (await sender.api.post('/conversations', { kind: 'direct', userId: a.id })) as { id: string };
  const mod = seedModeration(cid, sender.id, tag, 55, 3);
  const dmMod = seedModeration(dm.id, sender.id, `${tag}dm`, 1, 3);
  const own = seedSenderRetracted(cid, sender.id, tag);
  msgs.push(...mod, ...dmMod, own);

  const page = await (await browser.newContext()).newPage();
  await adminSignIn(page, a.email);
  await adminSettled(page);
  await navItem(page, /^moderation$/i).click();
  await expect(page.getByRole('heading', { name: 'Moderation log' })).toBeVisible({ timeout: 15000 });

  const mine = page.getByRole('row').filter({ hasText: tag });
  await expect(mine.first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(`${tag} original 0`, { exact: true })).toBeVisible();
  await expect(page.getByText(`${tag} reason 0`, { exact: true })).toBeVisible();
  await expect(page.getByText(`r14ui${id}`).first()).toBeVisible();
  const first = await mine.count();
  expect(first, 'first page is capped').toBeLessThan(56);

  const more = page.getByRole('button', { name: 'Load more', exact: true });
  await expect(more).toBeVisible();
  await more.click();
  await expect(mine).toHaveCount(56, { timeout: 10000 });
  await expect(page.getByText('Direct message').first()).toBeVisible();
  const times = await page.getByRole('row').locator('td:nth-child(5)').allInnerTexts();
  expect(new Set(times.filter((t) => t.includes(tag))).size, 'no repeated rows').toBe(56);
  await expect(page.getByText('SENDER-OWN')).toHaveCount(0);
});
