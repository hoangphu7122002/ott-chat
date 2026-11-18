import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { AN, PASSWORD } from './support/fixtures';

/**
 * The admin app's tables, moderation triage, dashboard and dialog behaviour:
 * what only a real browser can show (focus, keys, URL, sticky positioning).
 *
 * It needs data to sort, filter and triage, so it runs against the admin app's
 * built-in mocks (`VITE_USE_MOCK_*=true`, any email/password signs in):
 *
 *   VITE_PORT=5290 VITE_USE_MOCK_IDENTITY=true VITE_USE_MOCK_ANALYTICS=true \
 *     VITE_USE_MOCK_ADMIN=true pnpm --filter @ott/admin dev
 *   ADMIN_BASE_URL=http://localhost:5290 pnpm exec playwright test admin-ux
 *
 * The mock accounts and moderation lists are fixed, so the assertions name rows.
 */

const ADMIN_URL = process.env.ADMIN_BASE_URL ?? 'http://localhost:5174';

async function open(page: Page, section: string, query = ''): Promise<void> {
  await page.goto(`${ADMIN_URL}/${query}`);
  await page.getByLabel('Email').fill(AN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('navigation')).toBeVisible();
  await page.getByRole('navigation').getByRole('button', { name: section, exact: true }).click();
}

test.use({ viewport: { width: 1280, height: 800 } });

test.describe('tables', () => {
  test('accounts: sortable header, sticky, URL state, chips, empty states', async ({ page }) => {
    await open(page, 'Accounts');
    const table = page.getByRole('table');
    await expect(table).toBeVisible();
    await expect(page.getByRole('button', { name: 'Lock', exact: true }).first()).toBeVisible();

    // Sticky header on desktop.
    const name = page.getByRole('columnheader', { name: /Name/ });
    expect(await name.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');

    // Sorting: aria-sort follows the click, and the URL carries it.
    await expect(name).toHaveAttribute('aria-sort', 'none');
    await name.getByRole('button').click();
    await expect(name).toHaveAttribute('aria-sort', 'ascending');
    await expect(page).toHaveURL(/sort=name%3Aasc|sort=name:asc/);
    await name.getByRole('button').click();
    await expect(name).toHaveAttribute('aria-sort', 'descending');

    // The sort survives a reload (state is in the URL).
    await page.reload();
    await expect(page.getByRole('columnheader', { name: /Name/ })).toHaveAttribute('aria-sort', 'descending');

    // Status filter becomes a removable chip, in the URL, with a count.
    await page.getByLabel('Status').selectOption('locked');
    const chips = page.getByRole('list', { name: 'Active filters' });
    await expect(chips.getByRole('button', { name: 'Remove filter: Status: Locked' })).toBeVisible();
    await expect(page).toHaveURL(/status=locked/);
    await expect(page.getByText(/of \d+ loaded rows match/)).toBeVisible();
    await chips.getByRole('button', { name: 'Remove filter: Status: Locked' }).click();
    await expect(page).not.toHaveURL(/status=locked/);

    // A search that matches nothing is "filtered", with a way out.
    await page.getByRole('searchbox').fill('zzzz-no-such-person');
    await expect(page.locator('[data-empty-kind="filtered"]')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).last().click();
    await expect(page.locator('[data-empty-kind]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Lock', exact: true }).first()).toBeVisible();
  });

  test('users: numbers right-aligned, sort by messages', async ({ page }) => {
    await open(page, 'Users');
    const messages = page.getByRole('columnheader', { name: /Messages/ });
    await expect(messages).toBeVisible();
    expect(await messages.evaluate((el) => getComputedStyle(el).textAlign)).toBe('right');
    await messages.getByRole('button').click();
    await expect(messages).toHaveAttribute('aria-sort', 'descending');
  });
});

test.describe('accounts dialog', () => {
  test('traps focus, closes on Escape, returns focus to the trigger', async ({ page }) => {
    await open(page, 'Accounts');
    const trigger = page.getByRole('button', { name: 'Lock', exact: true }).first();
    await trigger.focus();
    await trigger.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledBy = await dialog.getAttribute('aria-labelledby');
    await expect(page.locator(`#${labelledBy}`)).toContainText('Lock');

    // Focus starts inside, and Tab never leaves.
    const inside = () => dialog.evaluate((el) => el.contains(document.activeElement));
    expect(await inside()).toBe(true);
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      expect(await inside()).toBe(true);
    }
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(await inside()).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
});

test.describe('moderation', () => {
  test('keyboard triage: approve advances, undo restores, batch reject with a reason', async ({ page }) => {
    await open(page, 'Moderation');
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByText('Approve keeps the message removed.')).toBeVisible();

    const rows = page.locator('tr[data-row-id]');
    await expect(rows.first()).toBeVisible();
    const firstId = await rows.nth(0).getAttribute('data-row-id');
    const secondId = await rows.nth(1).getAttribute('data-row-id');

    // J lands on the first entry; A approves it and moves on to the next one.
    await page.keyboard.press('j');
    await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('a');
    await expect(page.getByRole('status').filter({ hasText: 'Approved 1' })).toBeVisible();
    await expect(page.locator(`tr[data-row-id="${firstId}"]`)).toHaveAttribute('data-review', 'approved');
    await expect(page.locator(`tr[data-row-id="${secondId}"]`)).toHaveAttribute('aria-current', 'true');

    // Undo from the toast puts it back.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator(`tr[data-row-id="${firstId}"]`)).toHaveAttribute('data-review', 'pending');

    // Typing in the search box never fires a shortcut.
    await page.getByRole('searchbox').fill('arj');
    await expect(page.locator('tr[data-review="approved"]')).toHaveCount(0);
    await page.getByRole('searchbox').fill('');

    // Select two with X + J, then reject them together with a reason.
    await page.getByRole('heading', { level: 1 }).click(); // leave the field
    await page.keyboard.press('x');
    await page.keyboard.press('j');
    await page.keyboard.press('x');
    const batch = page.getByRole('region', { name: 'Batch actions' });
    await expect(batch).toContainText('2 selected');
    await batch.getByRole('button', { name: 'Reject' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // Shortcuts are off while the dialog is open.
    await page.keyboard.press('a');
    await expect(page.locator('tr[data-review="approved"]')).toHaveCount(0);
    await dialog.getByLabel('Needs a second look').check();
    await dialog.getByRole('button', { name: 'Reject' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('tr[data-review="rejected"]')).toHaveCount(2);
    await expect(page.getByRole('status').filter({ hasText: 'Rejected 2' })).toBeVisible();
  });

  test('reject "removed by mistake" says the message is restored, and the details row records it', async ({
    page,
  }) => {
    await open(page, 'Moderation');
    const row = page.locator('tr[data-row-id]').first();
    await expect(row).toBeVisible();
    const id = await row.getAttribute('data-row-id');

    await row.getByRole('button', { name: 'Reject' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Removed by mistake: the message was fine').check();
    await expect(dialog.getByRole('note')).toContainText('restored');
    await dialog.getByRole('button', { name: 'Reject' }).click();

    const decided = page.locator(`tr[data-row-id="${id}"]`);
    await expect(decided).toHaveAttribute('data-review', 'rejected');
    await expect(decided).toContainText('message restored');
    await decided.getByRole('button', { name: 'Details' }).click();
    await expect(page.getByText('The message was restored to its conversation.')).toBeVisible();

    // The server keeps it: approving the same entry again reverses the restore.
    await decided.getByRole('button', { name: 'Approve' }).click();
    await expect(decided).toHaveAttribute('data-review', 'approved');
    await expect(decided).not.toContainText('message restored');
  });

  test('help popover documents the keys; details row shows context', async ({ page }) => {
    await open(page, 'Moderation');
    await expect(page.locator('tr[data-row-id]').first()).toBeVisible();

    const help = page.getByRole('button', { name: 'Keyboard shortcuts' });
    await expect(help).toHaveAttribute('aria-expanded', 'false');
    await help.click();
    await expect(help).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('group', { name: 'Keyboard shortcuts' })).toContainText('Approve');
    await page.keyboard.press('Escape');
    await expect(help).toHaveAttribute('aria-expanded', 'false');

    await page.locator('tr[data-row-id]').first().getByRole('button', { name: 'Details' }).click();
    await expect(page.getByText('Reporter')).toBeVisible();
    await expect(page.getByText('Not recorded: the server does not say who reported')).toBeVisible();
    await expect(page.getByText(/Removed by moderation/)).toBeVisible();
  });

  test('filters: reason chip in the URL, review filter, clear', async ({ page }) => {
    await open(page, 'Moderation');
    await expect(page.locator('tr[data-row-id]').first()).toBeVisible();
    await page.getByRole('combobox', { name: /^Reason/ }).selectOption('Harassment');
    await expect(page).toHaveURL(/reason=Harassment/);
    await expect(page.locator('tr[data-row-id]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Remove filter: Reason: Harassment' }).click();
    await expect(page.locator('tr[data-row-id]').nth(1)).toBeVisible();
  });
});

test.describe('dashboard', () => {
  test('six key figures with a change against the previous period, and a table fallback', async ({
    page,
  }) => {
    await open(page, 'Dashboard');
    const kpis = page.getByRole('region', { name: 'Key figures' });
    await expect(kpis).toBeVisible();
    await expect(kpis.getByRole('heading')).toHaveCount(6);
    await expect(kpis.getByText(/vs\. the \d+ days before/).first()).toBeVisible();

    const fallback = page.locator('details', { hasText: 'Show as table' }).first();
    await fallback.locator('summary').click();
    await expect(fallback.getByRole('table')).toBeVisible();
    await expect(fallback.getByRole('columnheader', { name: 'Day' })).toBeVisible();
  });

  test('three titled sections; joined and left share one Group membership card', async ({ page }) => {
    await open(page, 'Dashboard');
    for (const name of ['Activity', 'People', 'Content']) {
      await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
    }
    // One card, not two with the same empty message.
    await expect(page.getByRole('heading', { name: 'Group membership' })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: /Members who (joined|left)/ })).toHaveCount(0);

    const people = page.getByRole('region', { name: 'People', exact: true });
    const card = people.locator('section', { hasText: 'Group membership' });
    await card.getByText('Show as table').click();
    await expect(card.getByRole('columnheader', { name: 'Joined' })).toBeVisible();
    await expect(card.getByRole('columnheader', { name: 'Left' })).toBeVisible();

    // Cards in one section are equal height.
    const activity = page.getByRole('region', { name: 'Activity', exact: true });
    const heights = await activity
      .locator('section')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
    expect(new Set(heights).size).toBe(1);
  });
});
