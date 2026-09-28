import { expect, test } from '@playwright/test';
import { AN, apiFor, findUser, runId, signIn, tokenOf } from '@e2e/support/fixtures';
import { mediaTab, openInfo, scrollDrawerToEnd, sendImage, sendText, tiles } from './r11-browse-support';

test.setTimeout(400_000);

test('gallery pages when scrolled: >1 page, newest first, no dup/missing', async ({ page, request }) => {
  const id = runId();
  await signIn(page, AN);
  const api = apiFor(request, await tokenOf(page));
  const binh = await findUser(api, 'binh');
  const conv = (
    (await api.post('/conversations', { kind: 'group', name: `rb02 ${id}`, memberIds: [binh.id] })) as {
      id: string;
    }
  ).id;
  await page.goto(`/c/${conv}`);
  const N = 65;
  const names: string[] = [];
  for (let i = 0; i < N; i++) {
    const n = `p${String(i).padStart(2, '0')}-${id}.png`;
    await sendImage(page, n);
    names.push(n);
    if (i % 10 === 0) await sendText(api, conv, `filler ${i}`);
  }
  const first = (await api.get(`/conversations/${conv}/media?kind=image`)) as {
    items: unknown[];
    nextBeforeSeq: number | null;
  };
  console.log('api first page size', first.items.length, 'next', first.nextBeforeSeq);

  const reqs: string[] = [];
  page.on('response', async (r) => {
    if (r.url().includes('/media?'))
      reqs.push(
        `${r.status()} ${r.url().split('/api/v1')[1]} ${((await r.json().catch(() => ({}))) as { items?: unknown[] }).items?.length}`,
      );
  });
  await page.reload();
  await openInfo(page);
  await mediaTab(page).click();
  await expect(tiles(page).first()).toBeVisible({ timeout: 15_000 });
  const initial = await tiles(page).count();
  console.log('initial tiles', initial);
  expect(initial).toBeLessThan(N);
  await page.waitForTimeout(1500);
  console.log('after settle', await tiles(page).count(), reqs);
  const total = await scrollDrawerToEnd(page, tiles(page));
  console.log(
    'after scroll',
    total,
    reqs,
    'loadMore buttons',
    await page.getByRole('button', { name: /Load more|Loading/ }).count(),
  );
  await page.screenshot({ path: test.info().outputPath('after-scroll.png') });
  const titles = await tiles(page).evaluateAll((els) => els.map((e) => e.getAttribute('title')));
  expect(titles).toEqual([...names].reverse());
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);
});
