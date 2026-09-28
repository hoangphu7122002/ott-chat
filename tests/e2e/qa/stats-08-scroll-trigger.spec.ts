import { test, expect } from '@playwright/test';
import { signedInPage, tokenOf, apiFor, groupWith, runId, AN, BINH } from '@e2e/support/fixtures';

test('FR-3.2: does a real wheel-scroll to the top of the message pane fetch the previous page?', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const cid = await groupWith(api, `qa-wheel-${id}`, [BINH]);
  for (let i = 0; i < 65; i++) {
    await api.post(`/conversations/${cid}/messages`, {
      kind: 'text',
      body: `w-${String(i).padStart(3, '0')}`,
      clientMsgId: crypto.randomUUID(),
    });
  }

  const paged: string[] = [];
  an.on('request', (r) => {
    if (r.url().includes('/messages?') && r.url().includes('before=')) paged.push(r.url());
  });

  await an.goto(`/c/${cid}`);
  await an.waitForLoadState('networkidle');

  const pane = an.locator('div.overflow-y-auto').first();
  const box = await pane.boundingBox();
  console.log('message pane box:', JSON.stringify(box));
  expect(box).not.toBeNull();

  // Real mouse wheel, over the pane, until scrollTop is pinned at 0 for a while.
  for (let i = 0; i < 25; i++) {
    await an.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await an.mouse.wheel(0, -1200);
    await an.waitForTimeout(150);
  }
  await an.waitForTimeout(2000);

  const top = await pane.evaluate((el) => ({ scrollTop: el.scrollTop, scrollHeight: el.scrollHeight }));
  console.log('pane after wheeling:', JSON.stringify(top));
  console.log('paged requests triggered by scrolling alone:', JSON.stringify(paged));
  const stillHasButton = await an.getByRole('button', { name: /load older/i }).count();
  console.log('"Load older messages" button still present after scrolling to the top:', stillHasButton);
  const rendered = new Set(
    [...(await an.locator('body').innerText()).matchAll(/w-(\d{3})/g)].map((m) => m[1]),
  ).size;
  console.log('distinct messages rendered after scrolling to the top:', rendered, 'of 65');

  const all = [...(await an.locator('body').innerText()).matchAll(/w-(\d{3})/g)].map((m) => m[1]);
  console.log('occurrences:', all.length, 'first:', all[0], 'last:', all[all.length - 1]);
  expect(paged, 'scrolling up must load the previous page (FR-3.2)').not.toEqual([]);
  expect(rendered, 'all 65 reachable by scrolling alone').toBe(65);
  expect(all.length, 'no duplicates rendered').toBe(65);
  expect(all, 'rendered in seq order, no gaps').toEqual(
    Array.from({ length: 65 }, (_, i) => String(i).padStart(3, '0')),
  );
});

test('FR-3.2: repeated scroll-ups walk back 50 at a time through 130 messages, no dupes or gaps', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const cid = await groupWith(api, `qa-wheel3-${id}`, [BINH]);
  const N = 130;
  for (let i = 0; i < N; i++) {
    await api.post(`/conversations/${cid}/messages`, {
      kind: 'text',
      body: `m-${String(i).padStart(3, '0')}`,
      clientMsgId: crypto.randomUUID(),
    });
  }
  const paged: string[] = [];
  an.on('request', (r) => {
    if (r.url().includes('/messages?') && r.url().includes('before=')) paged.push(r.url());
  });
  await an.goto(`/c/${cid}`);
  await an.waitForLoadState('networkidle');
  const pane = an.locator('div.overflow-y-auto').first();
  const box = (await pane.boundingBox())!;
  for (let i = 0; i < 80; i++) {
    await an.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await an.mouse.wheel(0, -2000);
    await an.waitForTimeout(120);
  }
  await an.waitForTimeout(1500);
  const all = [...(await an.locator('body').innerText()).matchAll(/m-(\d{3})/g)].map((m) => m[1]);
  console.log('paged:', paged.map((u) => new URL(u).search).join(' '), '| rendered', all.length);
  expect(paged.length).toBe(2);
  expect(all).toEqual(Array.from({ length: N }, (_, i) => String(i).padStart(3, '0')));
});
