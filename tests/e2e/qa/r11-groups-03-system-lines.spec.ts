import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import { MESSAGES, hold, recordApi } from '@e2e/qa/offline-support';
import {
  UUID_RE,
  lineTexts,
  befriend,
  drawer,
  fresh,
  groupByApi,
  openThread,
  pageFor,
  send,
  shot,
  systemRows,
} from '@e2e/qa/r11-groups-support';

/**
 * Plan §3 item 1 + §4 system-line rules. The owner does every change FROM THE UI;
 * another member (Bea) sees each as a system line after reload (fresh context)
 * and after /sync (a second context that had the thread cached, reopened with
 * /messages held so only /sync can deliver).
 */
test('C-lines: add, remove, rename, transfer, leave → system lines for other members (reload + /sync), rules hold', async ({
  browser,
  request,
}) => {
  test.setTimeout(150_000);
  const id = runId();
  const tag = id.slice(-4);
  const owner = await fresh(request, `Otto ${tag}`);
  const ann = await fresh(request, `Ann ${tag}`); // removed
  const bea = await fresh(request, `Bea ${tag}`); // observer, gets ownership
  const cam = await fresh(request, `Cam ${tag}`); // added
  for (const u of [ann, bea, cam]) await befriend(owner, u);
  const name = `qa11 lines ${id}`;
  const renamed = `qa11 renamed ${id}`;
  const conv = await groupByApi(owner, name, [ann, bea]);
  await send(bea, conv, `bea-first-${id}`);

  // --- Bea's device #1: reads the thread once (cached), then closes -------
  const bea1 = await pageFor(browser, bea);
  const beaCtx = bea1.context();
  await openThread(bea1, conv);
  await expect(bea1.getByText(`bea-first-${id}`, { exact: true })).toBeVisible({ timeout: 15_000 });
  await bea1.waitForTimeout(1500);
  await bea1.close();

  // --- Owner does every change from the UI --------------------------------
  const po = await pageFor(browser, owner);
  await openThread(po, conv); // also marks bea's message read → receipt for Bea
  await expect(po.getByText(`bea-first-${id}`, { exact: true })).toBeVisible();
  await po.goto(`/c/${conv}/info`);
  const d = drawer(po);

  // add Cam
  await d.getByRole('button', { name: 'Add members' }).click();
  let sheet = po.getByRole('dialog');
  await sheet.getByRole('checkbox', { name: cam.name }).check();
  await sheet.getByRole('button', { name: 'Add 1 person' }).click();
  await expect(d.getByRole('heading', { name: /Members · 4/ })).toBeVisible({ timeout: 10_000 });

  // remove Ann
  await d.getByRole('button', { name: `Options for ${ann.name}` }).click();
  await po.getByRole('dialog').getByRole('button', { name: 'Remove from group' }).click();
  sheet = po.getByRole('dialog');
  await expect(sheet).toContainText(`Remove ${ann.name} from the group?`);
  await sheet
    .getByRole('button', { name: /Remove from group|Confirm/ })
    .last()
    .click();
  await expect(d.getByRole('heading', { name: /Members · 3/ })).toBeVisible({ timeout: 10_000 });

  // rename
  await d.getByRole('button', { name: 'Rename group' }).click();
  sheet = po.getByRole('dialog');
  await sheet.getByLabel('Group name').fill(renamed);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(d.getByRole('heading', { name: renamed })).toBeVisible({ timeout: 10_000 });

  // transfer to Bea
  await d.getByRole('button', { name: `Options for ${bea.name}` }).click();
  await po.getByRole('dialog').getByRole('button', { name: 'Make owner' }).click();
  await po
    .getByRole('dialog')
    .getByRole('button', { name: /Make owner|Confirm/ })
    .last()
    .click();
  await expect(d.getByRole('button', { name: 'Leave group' })).toBeEnabled({ timeout: 10_000 });

  // leave
  await d.getByRole('button', { name: 'Leave group' }).click();
  await po
    .getByRole('dialog')
    .getByRole('button', { name: /Leave group|Confirm/ })
    .last()
    .click();
  await expect(po).toHaveURL(/\/$/, { timeout: 10_000 });

  const expected = [
    `${owner.name} created the group “${name}”`,
    `${owner.name} added ${cam.name}`,
    `${owner.name} removed ${ann.name}`,
    `${owner.name} renamed the group to “${renamed}”`,
    `${owner.name} made you the group owner`,
    `${owner.name} left the group`,
  ];

  // --- Bea, fresh context, reload ------------------------------------------
  const bea2 = await pageFor(browser, bea);
  await openThread(bea2, conv);
  await expect(systemRows(bea2)).toHaveCount(expected.length, { timeout: 10_000 });
  await bea2.reload();
  await expect(systemRows(bea2)).toHaveCount(expected.length, { timeout: 10_000 });
  await expect.poll(() => lineTexts(bea2), { timeout: 15_000 }).toEqual(expected);
  await shot(bea2, 'lines-bea-reload');
  await assertRules(bea2);

  // --- Bea device #1 reopens: /messages held, only /sync can deliver -------
  const bea1b = await beaCtx.newPage();
  const log = recordApi(bea1b);
  const held = await hold(bea1b, MESSAGES);
  await bea1b.goto(`/c/${conv}`);
  await expect(bea1b.getByTestId('thread-scroll')).toBeVisible();
  await expect
    .poll(() => log.filter((e) => e.path.startsWith('/api/v1/sync') && e.answeredAt).length, {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  await expect(systemRows(bea1b)).toHaveCount(expected.length, { timeout: 15_000 });
  await expect.poll(() => lineTexts(bea1b), { timeout: 15_000 }).toEqual(expected);
  await shot(bea1b, 'lines-bea-sync');
  console.log(
    `[C-lines] held /messages=${held.held.length} sync=${log.filter((e) => e.path.startsWith('/api/v1/sync')).length}`,
  );
  await held.release();

  // --- Cam (added): sees history from his join only (FR-2.3/4.3) -----------
  const pc = await pageFor(browser, cam);
  await openThread(pc, conv);
  await expect(systemRows(pc).first()).toContainText(`${owner.name} added you`, { timeout: 10_000 });
  await expect
    .poll(() => lineTexts(pc), { timeout: 15_000 })
    .toEqual([
      `${owner.name} added you`,
      `${owner.name} removed ${ann.name}`,
      `${owner.name} renamed the group to “${renamed}”`,
      `${owner.name} made ${bea.name} the group owner`,
      `${owner.name} left the group`,
    ]);
  await expect(pc.getByText(`bea-first-${id}`, { exact: true }), 'pre-join message hidden').toHaveCount(0);
  await shot(pc, 'lines-cam');

  // --- List row for a system-last group: localized sentence, no prefix -----
  const row = bea2
    .getByRole('navigation', { name: 'Conversations' })
    .getByRole('link', { name: new RegExp(renamed) });
  await bea2.goto('/');
  await expect(row).toContainText(`${owner.name} left the group`, { timeout: 10_000 });
  const rowText = await row.innerText();
  expect(rowText).not.toMatch(/You:|Otto [^\n]*: /);
  expect(rowText).not.toMatch(UUID_RE);
});

export async function assertRules(page: Page): Promise<void> {
  const scroll = page.getByTestId('thread-scroll');
  const text = await scroll.innerText();
  expect(text, 'no UUID on screen').not.toMatch(UUID_RE);
  expect(text, 'no unknown-person fallback').not.toMatch(/Unknown|someone/);

  const lines = systemRows(page);
  const n = await lines.count();
  const scrollBox = (await scroll.boundingBox())!;
  for (let i = 0; i < n; i++) {
    const row = lines.nth(i);
    const p = row.locator('p').last();
    const b = (await p.boundingBox())!;
    const centre = b.x + b.width / 2;
    const paneCentre = scrollBox.x + scrollBox.width / 2;
    expect(Math.abs(centre - paneCentre), `line ${i} centred`).toBeLessThanOrEqual(12);
    expect(await p.evaluate((el) => getComputedStyle(el).textAlign)).toBe('center');
    await expect(row.getByRole('button'), `line ${i}: no reaction/menu`).toHaveCount(0);
    await expect(row.getByLabel(/seen by/i), `line ${i}: no receipt`).toHaveCount(0);
    await expect(row.getByText(/^Seen by|^Sent$|^Delivered$/), `line ${i}: no status`).toHaveCount(0);
    await expect(
      row.locator('img, [aria-hidden="true"]:not(svg *)').filter({ hasText: /^[A-Z]{1,2}$/ }),
      `line ${i}: no avatar`,
    ).toHaveCount(0);
    expect(await row.getAttribute('data-message'), 'not a message row').toBeNull();
  }
}
