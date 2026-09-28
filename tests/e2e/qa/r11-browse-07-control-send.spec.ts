import { expect, test } from '@playwright/test';
import { AN, apiFor, findUser, runId, signIn, tokenOf } from '@e2e/support/fixtures';
import { threadScroll } from './ui-support';
import { openInfo, results, searchBox, sendText } from './r11-browse-support';

test.setTimeout(300_000);

for (const mode of ['control-no-jump', 'jump-then-send'] as const) {
  test(`own send while scrolled up lands in view: ${mode}`, async ({ page, request }) => {
    const id = runId();
    const tag = id.replace(/[^a-z0-9]/gi, '').slice(-8);
    await signIn(page, AN);
    const api = apiFor(request, await tokenOf(page));
    const binh = await findUser(api, 'binh');
    const conv = (
      (await api.post('/conversations', { kind: 'group', name: `rb07 ${id}`, memberIds: [binh.id] })) as {
        id: string;
      }
    ).id;
    for (let i = 0; i < 80; i++)
      await sendText(api, conv, i === 5 ? `needle Trường ${tag}` : `row ${i} ${tag}`);
    await page.goto(`/c/${conv}`);
    await expect(threadScroll(page).getByText(`row 79 ${tag}`)).toBeVisible({ timeout: 15_000 });
    if (mode === 'jump-then-send') {
      await openInfo(page);
      await searchBox(page).fill('truong');
      await expect(results(page)).toHaveCount(1, { timeout: 10_000 });
      await results(page).first().click();
      await expect(threadScroll(page).getByText(`needle Trường ${tag}`)).toBeInViewport({ timeout: 10_000 });
      await page.waitForTimeout(2500);
    } else {
      await page.getByRole('button', { name: /older/i }).click();
      await expect(threadScroll(page).getByText(`row 0 ${tag}`, { exact: true })).toBeAttached({
        timeout: 10_000,
      });
      await threadScroll(page).evaluate((el) => {
        el.scrollTop = 0;
      });
      await page.waitForTimeout(800);
    }
    await page.getByPlaceholder('Message').fill(`sent now ${tag}`);
    await page.getByRole('button', { name: 'Send' }).click();
    await page.waitForTimeout(2500);
    const inView = await threadScroll(page)
      .getByText(`sent now ${tag}`)
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        const p = el.closest('[data-testid="thread-scroll"]')!.getBoundingClientRect();
        return r.top >= p.top && r.bottom <= p.bottom;
      });
    console.log(mode, 'own send in view:', inView);
    test.info().annotations.push({ type: mode, description: String(inView) });
  });
}
