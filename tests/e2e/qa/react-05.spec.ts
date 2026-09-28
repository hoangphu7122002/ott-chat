import { expect, test } from '@playwright/test';
import {
  apiFor,
  groupWith,
  history,
  runId,
  signedInPage,
  tokenOf,
  AN,
  BINH,
  messageIn,
} from '@e2e/support/fixtures';
import { bubble, chipsOf } from './ui-support';

/*
 * `messageIn(page, body)` rather than `page.getByText(body)`: since T1 the
 * conversation list stays beside the thread and previews the last message, so
 * a bare getByText matches the preview AND the bubble and fails strict mode —
 * a failure that reads like a missing message and is not one (T11's reason 3;
 * repaired across the qa suite by T24). It scopes to the thread landmark.
 */

/* The bubble and the reaction chips moved into `./ui-support` when the
   redesign restyled them: `div.max-w-xs` is gone and the chips are now
   `<button>`s with accessible names. One definition, one place to fix (T24). */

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
  const body = await messageIn(an, text).count();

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
