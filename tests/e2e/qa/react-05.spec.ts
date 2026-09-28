import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { apiFor, groupWith, history, runId, signedInPage, tokenOf, AN, BINH } from '@e2e/support/fixtures';

function bubble(page: Page, text: string) {
  return page.locator('div.max-w-xs', { hasText: text }).last();
}
function chipsOf(page: Page, text: string) {
  return bubble(page, text).locator('span.rounded-full');
}

test('FR-5.5 · count shown matches the rows stored, both readers', async ({ browser, request }) => {
  test.setTimeout(120000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anToken = await tokenOf(an);
  const anApi = apiFor(request, anToken);
  const binh = await signedInPage(browser, BINH);
  const binhToken = await tokenOf(binh);
  const binhApi = apiFor(request, binhToken);

  const conversationId = await groupWith(anApi, `qa-count2-${id}`, [BINH]);
  const text = `count2-${id}`;
  const sent = (await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: text,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };

  const url = `/api/v1/conversations/${conversationId}/messages/${sent.id}/reactions`;
  for (const token of [anToken, binhToken]) {
    const r = await request.put(url, {
      headers: { Authorization: `Bearer ${token}` },
      data: { code: 'heart' },
    });
    expect(r.status()).toBe(204);
  }

  for (const [page, label, api] of [
    [an, 'an', anApi],
    [binh, 'binh', binhApi],
  ] as const) {
    await page.goto(`/c/${conversationId}`);
    await expect(bubble(page, text)).toBeVisible({ timeout: 20000 });
    await expect(chipsOf(page, text)).toHaveCount(1, { timeout: 10000 });
    const chips = await chipsOf(page, text).allInnerTexts();
    const server = (await history(api, conversationId)).find((m) => m.id === sent.id);

    console.log(
      `[COUNT] ${label} UI chips: ${JSON.stringify(chips)} | server: ${JSON.stringify(server?.reactions)}`,
    );
    expect(chips.join(' ')).toContain('2');
  }

  console.log(`[COUNT] MESSAGE_ID=${sent.id}`);

  await an.context().close();
  await binh.context().close();
});

test("FR-5.6 · the sender's own view of their retracted message", async ({ browser, request }) => {
  test.setTimeout(120000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anToken = await tokenOf(an);
  const anApi = apiFor(request, anToken);
  const conversationId = await groupWith(anApi, `qa-retract-self-${id}`, [BINH]);
  const text = `retractself-${id}`;
  const sent = (await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: text,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };

  const patched = await request.fetch(`/api/v1/conversations/${conversationId}/messages/${sent.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${anToken}` },
    data: {},
  });
  expect(patched.status()).toBe(200);

  await an.goto(`/c/${conversationId}`);
  await expect(an.getByPlaceholder('Message')).toBeVisible();
  await an.waitForTimeout(2000);
  const marker = await an.getByText('Message retracted').count();
  const body = await an.getByText(text).count();

  console.log(`[FR-5.6 self] sender sees marker=${marker} body=${body} MESSAGE_ID=${sent.id}`);

  // Can a non-sender retract someone else's message?
  const binh = await signedInPage(browser, BINH);
  const binhToken = await tokenOf(binh);
  const other = (await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: `notyours-${id}`,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };
  const bad = await request.fetch(`/api/v1/conversations/${conversationId}/messages/${other.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${binhToken}` },
    data: {},
  });

  console.log(
    `[FR-5.6 self] binh retracting an's message -> ${bad.status()} ${(await bad.text()).slice(0, 160)}`,
  );

  await an.context().close();
  await binh.context().close();
});
