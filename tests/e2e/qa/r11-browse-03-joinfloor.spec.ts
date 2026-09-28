import { expect, test } from '@playwright/test';
import { AN, apiFor, findUser, runId, signIn, signedInPage, thread, tokenOf } from '@e2e/support/fixtures';
import {
  filesTab,
  galleryPanel,
  mediaTab,
  openInfo,
  results,
  searchBox,
  sendImage,
  sendPdf,
  sendText,
  tiles,
} from './r11-browse-support';

test.setTimeout(180_000);

test('FR-4.3: a member added later sees no pre-join media and cannot search pre-join text', async ({
  page,
  request,
  browser,
}) => {
  const id = runId();
  await signIn(page, AN);
  const api = apiFor(request, await tokenOf(page));
  const binh = await findUser(api, 'binh');
  const chi = await findUser(api, 'chi');
  const conv = (
    (await api.post('/conversations', { kind: 'group', name: `rb03 ${id}`, memberIds: [binh.id] })) as {
      id: string;
    }
  ).id;
  const tag = id.replace(/[^a-z0-9]/gi, '');

  await page.goto(`/c/${conv}`);
  await sendImage(page, `pre-img-${id}.png`);
  await sendPdf(page, `pre-doc-${id}.pdf`);
  await sendText(api, conv, `Trần secret before ${tag}`);

  await api.post(`/conversations/${conv}/members`, { userId: chi.id });
  await page.reload();
  await sendImage(page, `post-img-${id}.png`);
  await sendText(api, conv, `Trần visible after ${tag}`);

  const c = await signedInPage(browser, 'chi@example.com');
  const chiApi = apiFor(request, await tokenOf(c));
  await c.goto(`/c/${conv}`);
  await expect(thread(c)).toBeVisible();
  await openInfo(c);
  await mediaTab(c).click();
  await expect(tiles(c)).toHaveCount(1, { timeout: 15_000 });
  await expect(tiles(c).first()).toHaveAttribute('title', `post-img-${id}.png`);
  await filesTab(c).click();
  await expect(galleryPanel(c).getByText('No files shared yet.')).toBeVisible({ timeout: 15_000 });

  await searchBox(c).fill(tag);
  await expect(results(c)).toHaveCount(1, { timeout: 15_000 });
  await expect(results(c).first()).toContainText('visible after');
  await searchBox(c).fill('secret');
  await expect(c.getByText('No messages match “secret”.')).toBeVisible({ timeout: 15_000 });

  // API cross-check
  const s = (await chiApi.get(`/conversations/${conv}/messages/search?q=tran`)) as {
    items: { body: string }[];
  };
  expect(s.items.map((m) => m.body).filter((b) => b.includes(tag))).toEqual([`Trần visible after ${tag}`]);
  for (const kind of ['image', 'document']) {
    const m = (await chiApi.get(`/conversations/${conv}/media?kind=${kind}`)) as {
      items: { media?: { filename?: string } }[];
    };
    console.log(
      'chi',
      kind,
      m.items.map((x) => x.media?.filename),
    );
    expect(m.items.map((x) => x.media?.filename ?? '').some((f) => f.startsWith('pre-'))).toBe(false);
  }
  // An (member since creation) sees both
  const anImgs = (await api.get(`/conversations/${conv}/media?kind=image`)) as { items: unknown[] };
  expect(anImgs.items.length).toBe(2);
});
