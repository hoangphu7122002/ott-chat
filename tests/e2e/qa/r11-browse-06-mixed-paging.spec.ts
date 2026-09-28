import { expect, test } from '@playwright/test';
import { AN, apiFor, findUser, runId, signIn, tokenOf } from '@e2e/support/fixtures';
import { mediaTab, openInfo, scrollDrawerToEnd, sendImage, sendVideo, tiles } from './r11-browse-support';

test.setTimeout(400_000);

test('gallery order across image/video page boundaries stays newest first', async ({ page, request }) => {
  const id = runId();
  await signIn(page, AN);
  const api = apiFor(request, await tokenOf(page));
  const binh = await findUser(api, 'binh');
  const conv = (
    (await api.post('/conversations', { kind: 'group', name: `rb06 ${id}`, memberIds: [binh.id] })) as {
      id: string;
    }
  ).id;
  await page.goto(`/c/${conv}`);
  const names: string[] = [];
  const v0 = `v0-${id}.mp4`;
  await sendVideo(page, v0, api, conv);
  names.push(v0);
  for (let i = 0; i < 35; i++) {
    const n = `m${String(i).padStart(2, '0')}-${id}.png`;
    await sendImage(page, n);
    names.push(n);
  }
  await page.reload();
  await openInfo(page);
  await mediaTab(page).click();
  await expect(tiles(page).first()).toBeVisible({ timeout: 15_000 });
  const first = await tiles(page).evaluateAll((els) => els.map((e) => e.getAttribute('title')));
  console.log('first render count', first.length, 'last few', first.slice(-3));
  await scrollDrawerToEnd(page, tiles(page));
  const titles = await tiles(page).evaluateAll((els) => els.map((e) => e.getAttribute('title')));
  console.log('final', titles.length, 'index of video', titles.indexOf(v0));
  expect(titles).toEqual([...names].reverse());
});
