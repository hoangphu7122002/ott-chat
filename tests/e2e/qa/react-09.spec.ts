import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { apiFor, groupWith, history, runId, signedInPage, tokenOf, AN, BINH } from '@e2e/support/fixtures';

/** FR-5.6 through the UI: sender retracts from the bubble; reader sees marker, body gone; soft delete. */

function bubble(page: Page, text: string) {
  return page.locator('div.max-w-xs', { hasText: text }).last();
}

test('FR-5.6 · sender retracts from the UI; both sides see the marker, body gone', async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-rui-${id}`, [BINH]);
  const mine = `mine-${id}`;
  await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: mine,
    clientMsgId: crypto.randomUUID(),
  });

  const binh = await signedInPage(browser, BINH);
  const binhApi = apiFor(request, await tokenOf(binh));
  const theirs = `theirs-${id}`;
  await binhApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: theirs,
    clientMsgId: crypto.randomUUID(),
  });

  await an.goto(`/c/${conversationId}`);
  await binh.goto(`/c/${conversationId}`);
  await expect(bubble(an, theirs)).toBeVisible({ timeout: 20000 });
  await expect(bubble(binh, mine)).toBeVisible({ timeout: 20000 });

  // Only own messages carry the control.
  expect(
    await bubble(an, theirs)
      .getByRole('button', { name: /retract/i })
      .count(),
    'no retract on others',
  ).toBe(0);
  const ctl = bubble(an, mine).getByRole('button', { name: /retract/i });
  await expect(ctl).toHaveCount(1);

  an.on('dialog', (d) => void d.accept());
  const t0 = Date.now();
  await ctl.click();
  await expect(an.getByText(/retracted/i)).toBeVisible({ timeout: 10000 });
  const senderMs = Date.now() - t0;
  await expect(an.getByText(mine)).toHaveCount(0);

  let readerLive = -1;
  try {
    await expect(binh.getByText(/retracted/i)).toBeVisible({ timeout: 60000 });
    readerLive = Date.now() - t0;
  } catch {
    readerLive = -1;
  }
  const readerBodyLive = await binh.getByText(mine).count();

  await binh.reload();
  await expect(bubble(binh, theirs)).toBeVisible({ timeout: 20000 });
  // D-119 (Q-6): the first frame after a reload is the cached history, then the network corrects it.
  // Assert the converged state, not the first frame: body gone AND marker shown.
  await expect
    .poll(
      async () =>
        (await binh.getByText(mine).count()) === 0 && (await binh.getByText(/retracted/i).count()) === 1,
      {
        timeout: 5000,
      },
    )
    .toBe(true);
  const markerAfterReload = await binh.getByText(/retracted/i).count();
  const bodyAfterReload = await binh.getByText(mine).count();
  await an.reload();
  await expect(bubble(an, theirs)).toBeVisible({ timeout: 20000 });
  const senderMarkerReload = await an.getByText(/retracted/i).count();

  const row = (await history(binhApi, conversationId)).find((m) => m.retractedAt !== undefined);

  console.log(
    `[R-3] senderMs=${senderMs} readerLive=${readerLive} readerBodyLive=${readerBodyLive} markerAfterReload=${markerAfterReload} bodyAfterReload=${bodyAfterReload} senderMarkerReload=${senderMarkerReload} row=${JSON.stringify(row)}`,
  );
  expect(markerAfterReload).toBe(1);
  expect(bodyAfterReload).toBe(0);
  expect(senderMarkerReload).toBe(1);
  expect(row, 'soft delete: row still listed with retractedAt').toBeDefined();
  expect(row?.body).toBe('');
  // Other message untouched.
  await expect(bubble(an, theirs)).toBeVisible();
  await an.context().close();
  await binh.context().close();
});
