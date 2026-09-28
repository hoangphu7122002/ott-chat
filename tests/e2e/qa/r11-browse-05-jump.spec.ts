import { expect, test } from '@playwright/test';
import { AN, apiFor, findUser, runId, signIn, tokenOf } from '@e2e/support/fixtures';
import { threadScroll } from './ui-support';
import { openInfo, results, searchBox, sendText } from './r11-browse-support';

test.setTimeout(300_000);

interface M {
  seq: number;
  body: string;
  id: string;
}

for (const at of [7, 60])
  test(`jump to a search result far back (row ${at} of 170): scrolls, highlights, no dup/missing rows, scroll still works`, async ({
    page,
    request,
  }) => {
    const id = runId();
    const tag = id.replace(/[^a-z0-9]/gi, '').slice(-8);
    await signIn(page, AN);
    const api = apiFor(request, await tokenOf(page));
    const binh = await findUser(api, 'binh');
    const conv = (
      (await api.post('/conversations', { kind: 'group', name: `rb05 ${id}`, memberIds: [binh.id] })) as {
        id: string;
      }
    ).id;
    const N = 170;
    let target = { seq: 0, id: '' };
    for (let i = 0; i < N; i++) {
      const body = i === at ? `needle Trường ${tag}` : `row ${String(i).padStart(3, '0')} ${tag}`;
      const s = await sendText(api, conv, body);
      if (i === at) target = s;
    }
    // full API history
    const all: M[] = [];
    let before: number | null = null;
    for (;;) {
      const q = before === null ? '' : `&before=${before}`;
      const p = (await api.get(`/conversations/${conv}/messages?limit=50${q}`)) as {
        items: M[];
        nextBeforeSeq: number | null;
      };
      all.push(...p.items);
      if (p.nextBeforeSeq === null || p.items.length === 0) break;
      before = p.nextBeforeSeq;
    }
    all.sort((a, b) => a.seq - b.seq);
    console.log('api history', all.length, 'target seq', target.seq);

    await page.goto(`/c/${conv}`);
    await expect(page.getByPlaceholder('Message')).toBeVisible();
    await expect(threadScroll(page).getByText(`row 169 ${tag}`)).toBeVisible({ timeout: 15_000 });
    const pre = await threadScroll(page).locator('[data-seq]').count();
    console.log('rows before jump', pre);

    await openInfo(page);
    await searchBox(page).fill('truong');
    await expect(results(page)).toHaveCount(1, { timeout: 10_000 });
    await results(page).first().click();

    const row = threadScroll(page).locator(`[data-seq="${target.seq}"]`);
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row).toBeInViewport({ timeout: 5_000 });
    const cls = await row.getAttribute('class');
    console.log('target class', cls);
    expect(cls ?? '').toMatch(/ring-2|bg-accent-soft/);
    await expect(row).toContainText(`needle Trường ${tag}`);
    await page.screenshot({ path: test.info().outputPath('jump.png') });

    const domSeqs = await threadScroll(page)
      .locator('[data-seq]')
      .evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-seq'))));
    const uniq = new Set(domSeqs);
    expect(uniq.size, 'no duplicate rows').toBe(domSeqs.length);
    expect(domSeqs, 'ascending').toEqual([...domSeqs].sort((a, b) => a - b));
    const lo = Math.min(...domSeqs),
      hi = Math.max(...domSeqs);
    const expected = all.filter((m) => m.seq >= lo && m.seq <= hi).map((m) => m.seq);
    console.log('dom rows', domSeqs.length, 'range', lo, hi, 'api in range', expected.length);
    expect(domSeqs, 'no missing rows vs API').toEqual(expected);
    // bodies around target
    const idx = all.findIndex((m) => m.seq === target.seq);
    for (const m of all.slice(Math.max(0, idx - 3), idx + 4)) {
      await expect(threadScroll(page).locator(`[data-seq="${m.seq}"]`)).toContainText(m.body);
    }
    // highlight fades
    await page.waitForTimeout(2600);
    console.log('class after 2.6s', await row.getAttribute('class'));

    // normal scrolling after: scroll to bottom, newest visible
    await threadScroll(page).evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.waitForTimeout(800);
    await expect(threadScroll(page).getByText(`row 169 ${tag}`)).toBeInViewport({ timeout: 5_000 });
    // scroll up to top: older loads to the very first
    for (let i = 0; i < 8; i++) {
      await threadScroll(page).evaluate((el) => {
        el.scrollTop = 0;
      });
      const older = threadScroll(page).getByRole('button', { name: /older|Loading/i });
      await page.waitForTimeout(1000);
      const n = await older.count();
      console.log(
        'at',
        at,
        'iter',
        i,
        'rows',
        await threadScroll(page).locator('[data-seq]').count(),
        n ? `${await older.innerText()} disabled=${await older.isDisabled()}` : 'no button',
      );
      if (n && !(await older.isDisabled())) await older.click({ timeout: 3000 }).catch(() => {});
      if (await threadScroll(page).getByText(`row 000 ${tag}`).count()) break;
    }
    await expect(threadScroll(page).getByText(`row 000 ${tag}`)).toBeVisible({ timeout: 10_000 });
    const finalSeqs = await threadScroll(page)
      .locator('[data-seq]')
      .evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-seq'))));
    expect(new Set(finalSeqs).size).toBe(finalSeqs.length);
    expect(finalSeqs).toEqual(all.map((m) => m.seq));
  });
