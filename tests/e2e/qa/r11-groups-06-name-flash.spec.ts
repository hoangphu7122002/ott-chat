import { expect, test } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import {
  befriend,
  fresh,
  groupByApi,
  lineTexts,
  pageFor,
  shot,
  systemRows,
} from '@e2e/qa/r11-groups-support';

/** Names in system lines: how long (if at all) does a line show "Unknown user" before names resolve? */
test('C-name-flash: system lines never show "Unknown user" for a known member (incl. removed/left)', async ({
  browser,
  request,
}) => {
  const id = runId();
  const tag = id.slice(-4);
  const owner = await fresh(request, `Oli ${tag}`);
  const ann = await fresh(request, `Ada ${tag}`);
  const bea = await fresh(request, `Bo ${tag}`);
  await befriend(owner, ann);
  await befriend(owner, bea);
  const conv = await groupByApi(owner, `qa11 flash ${id}`, [ann, bea]);
  await owner.api.del(`/conversations/${conv}/members/${ann.id}`);
  await owner.api.post(`/conversations/${conv}/owner`, { userId: bea.id });
  await owner.api.del(`/conversations/${conv}/members/${owner.id}`);
  const page = await pageFor(browser, bea);
  const seen = new Set<string>();
  let firstShown = 0;
  let resolvedAt = 0;
  await page.goto(`/c/${conv}`);
  await expect(systemRows(page)).toHaveCount(4, { timeout: 15_000 });
  await page.waitForTimeout(1000);
  const t0 = Date.now();
  await page.reload(); // cached first paint (D-119) — the path that showed "Unknown user"

  while (Date.now() - t0 < 8000) {
    const n = await systemRows(page).count();
    if (n >= 4) {
      if (firstShown === 0) firstShown = Date.now() - t0;
      const lines = await lineTexts(page);
      lines.forEach((l) => seen.add(l));
      if (!lines.some((l) => /Unknown user/.test(l))) {
        resolvedAt = Date.now() - t0;
        break;
      }
      if (seen.size < 12) await shot(page, 'name-flash');
    }
    await page.waitForTimeout(25);
  }
  console.log(
    `[C-name-flash] linesShown=${firstShown}ms resolved=${resolvedAt}ms seen=${JSON.stringify([...seen])}`,
  );
  expect(resolvedAt, 'names resolve at all').toBeGreaterThan(0);
  expect(
    [...seen].filter((l) => /Unknown user/.test(l)),
    'no "Unknown user" ever painted',
  ).toEqual([]);
});
