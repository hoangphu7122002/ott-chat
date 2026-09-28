import { expect, test } from '@playwright/test';
import { AN, apiFor, findUser, runId, signIn, tokenOf } from '@e2e/support/fixtures';
import { threadScroll } from './ui-support';
import { openInfo, results, searchBox, sendText } from './r11-browse-support';

test.setTimeout(180_000);

for (const mode of ['control-no-jump', 'after-jump'] as const)
  test(`older history still loads above: ${mode}`, async ({ page, request }) => {
    const id = runId();
    const tag = id.replace(/[^a-z0-9]/gi, '').slice(-8);
    await signIn(page, AN);
    const api = apiFor(request, await tokenOf(page));
    const binh = await findUser(api, 'binh');
    const conv = (
      (await api.post('/conversations', { kind: 'group', name: `rb08 ${id}`, memberIds: [binh.id] })) as {
        id: string;
      }
    ).id;
    for (let i = 0; i < 170; i++)
      await sendText(
        api,
        conv,
        i === 60 ? `needle Trường ${tag}` : `row ${String(i).padStart(3, '0')} ${tag}`,
      );
    const reqs: string[] = [];
    page.on('request', (r) => {
      if (/\/messages(\?|$)/.test(r.url())) reqs.push(r.url().split('/api/v1')[1] ?? '');
    });
    await page.goto(`/c/${conv}`);
    await expect(threadScroll(page).getByText(`row 169 ${tag}`)).toBeVisible({ timeout: 15_000 });
    if (mode === 'after-jump') {
      await openInfo(page);
      await searchBox(page).fill('truong');
      await expect(results(page)).toHaveCount(1, { timeout: 10_000 });
      await results(page).first().click();
      await expect(threadScroll(page).getByText(`needle Trường ${tag}`)).toBeInViewport({ timeout: 15_000 });
      await page.waitForTimeout(2500);
    }
    const olderBtn = threadScroll(page).getByRole('button', { name: /older|Loading/i });
    for (let i = 0; i < 6; i++) {
      await threadScroll(page).evaluate((el) => {
        el.scrollTop = 0;
      });
      await page.waitForTimeout(1000);
      const n = await olderBtn.count();
      const state = n ? `${await olderBtn.innerText()} disabled=${await olderBtn.isDisabled()}` : 'none';
      const rows = await threadScroll(page).locator('[data-seq]').count();
      console.log(mode, 'iter', i, 'rows', rows, 'older button:', state);
      if (n && !(await olderBtn.isDisabled())) await olderBtn.click({ timeout: 3000 }).catch(() => {});
      if (await threadScroll(page).getByText(`row 000 ${tag}`).count()) break;
    }
    console.log(mode, 'requests', reqs);
    await page.screenshot({ path: test.info().outputPath('state.png') });
    await expect(threadScroll(page).getByText(`row 000 ${tag}`)).toBeAttached({ timeout: 5000 });
  });
