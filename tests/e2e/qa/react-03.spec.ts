import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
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
  thread,
} from '@e2e/support/fixtures';
import { bubble, chipsOf } from './ui-support';

/*
 * `messageIn(page, body)` rather than `page.getByText(body)`: since T1 the
 * conversation list stays beside the thread and previews the last message, so
 * a bare getByText matches the preview AND the bubble and fails strict mode —
 * a failure that reads like a missing message and is not one (T11's reason 3;
 * repaired across the qa suite by T24). It scopes to the thread landmark.
 */

/**
 * Isolates the *rendering* path from the broken client request:
 * the reaction is written through the API (which works), then we ask what
 * each open browser shows — live, and after a reload.
 */

/* The bubble and the reaction chips moved into `./ui-support` when the
   redesign restyled them: `div.max-w-xs` is gone and the chips are now
   `<button>`s with accessible names. One definition, one place to fix (T24). */

test('FR-5.5 · reaction written server-side: live propagation and reload rendering', async ({
  browser,
  request,
}) => {
  test.setTimeout(180000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anToken = await tokenOf(an);
  const anApi = apiFor(request, anToken);
  const conversationId = await groupWith(anApi, `qa-live-${id}`, [BINH]);

  const text = `live-${id}`;
  const sent = (await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: text,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };

  const binh = await signedInPage(browser, BINH);
  const binhApi = apiFor(request, await tokenOf(binh));

  for (const page of [an, binh]) {
    await page.goto(`/c/${conversationId}`);
    await expect(page.getByPlaceholder('Message')).toBeVisible();
    await expect(bubble(page, text)).toBeVisible({ timeout: 20000 });
    await expect(chipsOf(page, text)).toHaveCount(0);
  }

  // An reacts, through the API, with the shape the server accepts.
  const t0 = Date.now();
  const put = await request.put(`/api/v1/conversations/${conversationId}/messages/${sent.id}/reactions`, {
    headers: { Authorization: `Bearer ${anToken}` },
    data: { code: 'heart' },
  });
  expect(put.status()).toBe(204);

  const liveMs = async (page: Page, label: string) => {
    try {
      await expect(chipsOf(page, text)).toHaveCount(1, { timeout: 20000 });
      const ms = Date.now() - t0;

      console.log(
        `[LIVE] ${label} saw the chip live after ${ms}ms: ${JSON.stringify(await chipsOf(page, text).allInnerTexts())}`,
      );
      return ms;
    } catch {
      console.log(`[LIVE] ${label} never saw the chip live (20s)`);
      return -1;
    }
  };

  const anLive = await liveMs(an, "an (the reactor's own other tab-equivalent)");
  const binhLive = await liveMs(binh, 'binh (the other user)');

  for (const [page, label, api] of [
    [an, 'an', anApi],
    [binh, 'binh', binhApi],
  ] as const) {
    await page.reload();
    await expect(page.getByPlaceholder('Message')).toBeVisible();
    await expect(bubble(page, text)).toBeVisible({ timeout: 20000 });
    const r0 = Date.now();
    let ok = true;
    try {
      await expect(chipsOf(page, text)).toHaveCount(1, { timeout: 15000 });
    } catch {
      ok = false;
    }
    const server = (await history(api, conversationId)).find((m) => m.id === sent.id);

    console.log(
      `[RELOAD] ${label}: chip after reload = ${ok} (${Date.now() - r0}ms) chips=${JSON.stringify(await chipsOf(page, text).allInnerTexts())} | server view: ${JSON.stringify(server?.reactions)}`,
    );
  }

  console.log(`[SUMMARY] anLive=${anLive} binhLive=${binhLive} MESSAGE_ID=${sent.id}`);

  await an.context().close();
  await binh.context().close();
});

test('FR-5.5 · the codes the tap buttons send vs the codes the server accepts', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anToken = await tokenOf(an);
  const anApi = apiFor(request, anToken);
  const conversationId = await groupWith(anApi, `qa-codes-${id}`, [BINH]);
  const sent = (await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: `codes-${id}`,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };

  // The six buttons MessageFooter renders, in its own order.
  for (const code of ['like', 'heart', 'haha', 'wow', 'sad', 'angry', 'laugh']) {
    const r = await request.put(`/api/v1/conversations/${conversationId}/messages/${sent.id}/reactions`, {
      headers: { Authorization: `Bearer ${anToken}` },
      data: { code },
    });

    console.log(`[CODES] {"reaction":"${code}"} -> ${r.status()} ${(await r.text()).slice(0, 120)}`);
  }

  await an.context().close();
});

test('FR-5.6 · is there any way to retract from the UI at all', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-retract-ui-${id}`, [BINH]);
  const text = `retractui-${id}`;
  await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: text,
    clientMsgId: crypto.randomUUID(),
  });

  await an.goto(`/c/${conversationId}`);
  await expect(bubble(an, text)).toBeVisible({ timeout: 20000 });

  const b = bubble(an, text);
  await b.click({ button: 'right' }).catch(() => undefined);
  await b.hover();
  await an.waitForTimeout(1000);
  const controls = await b
    .locator('button')
    .evaluateAll((els) =>
      els.map((e) => ({ label: e.getAttribute('aria-label'), text: (e.textContent ?? '').trim() })),
    );
  const pageWide = await an
    .locator('button')
    .evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim()));

  console.log('[FR-5.6 UI] buttons inside my own bubble:', JSON.stringify(controls));

  console.log('[FR-5.6 UI] every button on the page:', JSON.stringify(pageWide));

  await an.context().close();
});

test('FR-5.6 · does a reader see the retraction without reloading', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anToken = await tokenOf(an);
  const anApi = apiFor(request, anToken);
  const conversationId = await groupWith(anApi, `qa-retract-live-${id}`, [BINH]);
  const text = `retractlive-${id}`;
  const sent = (await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: text,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };

  const binh = await signedInPage(browser, BINH);
  await binh.goto(`/c/${conversationId}`);
  await expect(bubble(binh, text)).toBeVisible({ timeout: 20000 });

  const t0 = Date.now();
  const patched = await request.fetch(`/api/v1/conversations/${conversationId}/messages/${sent.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${anToken}` },
    data: {},
  });
  expect(patched.status()).toBe(200);

  let liveMs = -1;
  try {
    await expect(thread(binh).getByText('Message retracted')).toBeVisible({ timeout: 20000 });
    liveMs = Date.now() - t0;
  } catch {
    liveMs = -1;
  }
  const bodyStillThere = await messageIn(binh, text).count();

  console.log(
    `[FR-5.6 live] reader saw the marker live after ${liveMs}ms | original body still on screen: ${bodyStillThere}`,
  );

  await binh.reload();
  await expect(binh.getByPlaceholder('Message')).toBeVisible();
  // Scoped to the thread: "Message retracted" is also what the list pane
  // previews for that conversation, and the pane holds a row per group this
  // suite has made — two rows, one strict-mode failure (T24).
  await expect(thread(binh).getByText('Message retracted')).toBeVisible({ timeout: 20000 });
  const bodyAfter = await messageIn(binh, text).count();

  console.log(`[FR-5.6 live] after reload: marker visible, body count = ${bodyAfter} MESSAGE_ID=${sent.id}`);

  await an.context().close();
  await binh.context().close();
});
