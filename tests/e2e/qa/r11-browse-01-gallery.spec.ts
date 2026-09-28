import { expect, test } from '@playwright/test';
import { AN, apiFor, findUser, runId, signIn, thread, tokenOf } from '@e2e/support/fixtures';
import {
  filesTab,
  galleryPanel,
  mediaTab,
  openInfo,
  sendImage,
  sendPdf,
  sendVideo,
  tiles,
} from './r11-browse-support';

test.setTimeout(180_000);

test('gallery: only this conversation, newest first, opens; files list; empty states', async ({
  page,
  request,
  context,
}) => {
  const id = runId();
  await signIn(page, AN);
  const api = apiFor(request, await tokenOf(page));
  const binh = await findUser(api, 'binh');
  const mk = async (n: string) =>
    ((await api.post('/conversations', { kind: 'group', name: n, memberIds: [binh.id] })) as { id: string })
      .id;
  const convA = await mk(`rb01 A ${id}`);
  const convB = await mk(`rb01 B ${id}`);
  const convEmpty = await mk(`rb01 E ${id}`);

  // Other conversation: one image + one doc that must never show in A.
  await page.goto(`/c/${convB}`);
  await sendImage(page, `B-img-${id}.png`);
  await sendPdf(page, `B-doc-${id}.pdf`);

  await page.goto(`/c/${convA}`);
  await sendImage(page, `A-img1-${id}.png`);
  await sendPdf(page, `A-doc1-${id}.pdf`);
  await sendVideo(page, `A-vid-${id}.mp4`, api, convA);
  await sendImage(page, `A-img2-${id}.png`);
  await sendPdf(page, `A-doc2-${id}.pdf`);

  await openInfo(page);
  await mediaTab(page).click();
  await expect(tiles(page)).toHaveCount(3, { timeout: 15_000 });
  const titles = await tiles(page).evaluateAll((els) => els.map((e) => e.getAttribute('title')));
  console.log('media titles', titles);
  expect(titles, 'newest first, only A media').toEqual([
    `A-img2-${id}.png`,
    `A-vid-${id}.mp4`,
    `A-img1-${id}.png`,
  ]);
  const labels = await tiles(page).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(labels[1]).toMatch(/^Video, /);

  // Open an image tile: new tab decodes the same bytes.
  const first = tiles(page).first();
  await expect(first).toHaveAttribute('href', /Signature|X-Amz/, { timeout: 15_000 });
  const [popup] = await Promise.all([context.waitForEvent('page'), first.click()]);
  await popup.waitForLoadState();
  const img = await popup.evaluate(() => {
    const i = document.querySelector('img');
    return i ? { w: i.naturalWidth, h: i.naturalHeight } : null;
  });
  console.log('opened image', popup.url().slice(0, 80), img);
  expect(img).toEqual({ w: 2, h: 2 });
  await popup.close();

  // Video tile opens the video.
  const vidHref = await tiles(page).nth(1).getAttribute('href');
  expect(vidHref).toBeTruthy();
  const vr = await request.get(vidHref ?? '');
  expect(vr.status()).toBe(200);
  expect(vr.headers()['content-type']).toContain('video/mp4');

  // Files tab.
  await filesTab(page).click();
  const fileLinks = galleryPanel(page).getByRole('link');
  await expect(fileLinks).toHaveCount(2, { timeout: 15_000 });
  const names = await fileLinks.allInnerTexts();
  console.log('files', names);
  expect(names[0]).toContain(`A-doc2-${id}.pdf`);
  expect(names[1]).toContain(`A-doc1-${id}.pdf`);
  for (const n of names) expect(n).toMatch(/\d+(\.\d+)?\s?(B|KB|kB)/);
  const panelText = await galleryPanel(page).innerText();
  console.log('files panel text', JSON.stringify(panelText));
  expect(panelText).not.toContain(`B-doc-${id}`);
  // date shown beside each row (some date-ish text)
  expect(
    panelText.split('\n').filter((l) => /\d/.test(l) && !/pdf|KB|kB|B$/.test(l)).length,
  ).toBeGreaterThanOrEqual(2);
  await expect(fileLinks.first()).toHaveAttribute('download', `A-doc2-${id}.pdf`);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }).catch(() => null),
    fileLinks.first().click(),
  ]);
  {
    const href0 = await fileLinks.first().getAttribute('href');
    const r0 = await request.get(href0 ?? '');
    console.log(
      'href origin',
      new URL(href0 ?? '').origin,
      'page origin',
      new URL(page.url()).origin,
      'content-disposition',
      r0.headers()['content-disposition'],
      r0.status(),
      (await r0.body()).subarray(0, 5).toString(),
    );
    expect(r0.status()).toBe(200);
  }
  if (download) {
    console.log('download suggested', download.suggestedFilename());
    // cross-origin locally (LocalStack :4566) -> `download` attr ignored; recorded, not asserted here
    test.info().annotations.push({ type: 'download-name', description: download.suggestedFilename() });
  } else {
    const href = await fileLinks.first().getAttribute('href');
    const r = await request.get(href ?? '');
    console.log(
      'no download event; GET',
      r.status(),
      r.headers()['content-type'],
      r.headers()['content-disposition'],
    );
    expect(r.status()).toBe(200);
    expect((await r.body()).subarray(0, 5).toString()).toBe('%PDF-');
  }

  // Empty states.
  await page.goto(`/c/${convEmpty}`);
  await expect(thread(page)).toBeVisible();
  await openInfo(page);
  await mediaTab(page).click();
  await expect(galleryPanel(page).getByText('No photos or videos shared yet.')).toBeVisible();
  await filesTab(page).click();
  await expect(galleryPanel(page).getByText('No files shared yet.')).toBeVisible();
});
