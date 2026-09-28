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
import { LIVE_PUSH, bubble, chipsOf, openConversation, react, sendViaUi } from './ui-support';

/*
 * `messageIn(page, body)` rather than `page.getByText(body)`: since T1 the
 * conversation list stays beside the thread and previews the last message, so
 * a bare getByText matches the preview AND the bubble and fails strict mode —
 * a failure that reads like a missing message and is not one (T11's reason 3;
 * repaired across the qa suite by T24). It scopes to the thread landmark.
 */

/**
 * QA probe — FR-5.5 (reactions), FR-5.6 (retraction), FR-5.1 (emoji).
 * Every test builds its own group, its own message, keyed by a unique run id.
 *
 * The bubble, the chips, the send-and-wait and the reaction tap all moved into
 * `./ui-support` when the redesign restyled them — see that file for what each
 * one is anchored to now and why (T24).
 */

test('FR-5.5 · tap heart on a freshly sent message — latency, toggle, replace', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-react-${id}`, [BINH]);

  const calls: { method: string; url: string; status: number; body: string }[] = [];
  an.on('response', async (r) => {
    if (/\/reactions$/.test(new URL(r.url()).pathname)) {
      calls.push({
        method: r.request().method(),
        url: r.url(),
        status: r.status(),
        body: await r.text().catch(() => '<unreadable>'),
      });

      console.log('[reaction request body]', r.request().postData());
    }
  });
  const consoleErrors: string[] = [];
  an.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });

  const text = `fresh-${id}`;
  await openConversation(an, conversationId);
  await sendViaUi(an, text);

  const chips = chipsOf(an, text);
  await expect(chips).toHaveCount(0);

  // --- tap ❤️ ---
  const t0 = Date.now();
  await react(an, text, 'heart');

  let firstPaint = -1;
  try {
    await expect(chips).toHaveCount(1, { timeout: 1000 });
    firstPaint = Date.now() - t0;
  } catch {
    firstPaint = -1;
  }
  let settled = -1;
  try {
    await expect(chips).toHaveCount(1, { timeout: 15000 });
    settled = Date.now() - t0;
  } catch {
    settled = -1;
  }

  console.log(`[FR-5.5] chip within 1s: ${firstPaint}ms | chip ever: ${settled}ms`);

  console.log('[FR-5.5] reaction HTTP calls:', JSON.stringify(calls, null, 2));

  console.log('[FR-5.5] console errors:', JSON.stringify(consoleErrors.slice(0, 10)));

  const chipText = settled >= 0 ? await chips.first().innerText() : '<no chip>';

  console.log('[FR-5.5] chip text after heart tap:', JSON.stringify(chipText));

  // What the server actually has, via the same API the UI reads history with.
  const afterHeart = (await history(anApi, conversationId)).find((m) => m.body === text);

  console.log('[FR-5.5] server message after heart:', JSON.stringify(afterHeart));

  expect(settled, 'a chip must appear after tapping ❤️').toBeGreaterThanOrEqual(0);
  expect(afterHeart?.reactions ?? [], 'server must have recorded the heart').toEqual([
    { code: 'heart', count: 1, mine: true },
  ]);
  expect(firstPaint, 'chip must appear within 1s of the tap').toBeGreaterThanOrEqual(0);

  await an.context().close();
});

test('FR-5.5 · tap the same reaction again removes it', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-react-toggle-${id}`, [BINH]);

  const text = `toggle-${id}`;
  await openConversation(an, conversationId);
  await sendViaUi(an, text);

  const chips = chipsOf(an, text);
  await react(an, text, 'heart');
  await expect(chips).toHaveCount(1, { timeout: 10000 });
  const serverAfterFirst = (await history(anApi, conversationId)).find((m) => m.body === text);

  await react(an, text, 'heart');
  let uiRemoved = true;
  try {
    await expect(chips).toHaveCount(0, { timeout: 10000 });
  } catch {
    uiRemoved = false;
  }
  const serverAfterSecond = (await history(anApi, conversationId)).find((m) => m.body === text);

  console.log(
    '[FR-5.5 toggle] after 1st tap:',
    JSON.stringify(serverAfterFirst?.reactions),
    '| after 2nd tap (server):',
    JSON.stringify(serverAfterSecond?.reactions),
    '| ui removed chip:',
    uiRemoved,
  );

  expect(uiRemoved, 'tapping the same reaction again must remove the chip').toBeTruthy();
  expect(serverAfterSecond?.reactions ?? [], 'server must have no reactions left').toEqual([]);

  await an.context().close();
});

test('FR-5.5 · tapping a different reaction replaces, never adds a second', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-react-replace-${id}`, [BINH]);

  const text = `replace-${id}`;
  await openConversation(an, conversationId);
  await sendViaUi(an, text);

  // The wire, because "the chip vanished" and "the request was refused" look
  // identical on screen: `tap()` reverts its own optimistic change when the
  // call fails, so a rejected replace ends with no chip at all.
  const wire: string[] = [];
  an.on('requestfinished', async (req) => {
    if (!/\/reactions$/.test(new URL(req.url()).pathname)) return;
    const res = await req.response();
    wire.push(
      `${req.method()} ${req.postData() ?? ''} -> ${res?.status()} ${await res?.text().catch(() => '')}`,
    );
  });

  const chips = chipsOf(an, text);
  await react(an, text, 'heart');
  await expect(chips).toHaveCount(1, { timeout: 10000 });

  await react(an, text, 'haha');
  await an.waitForTimeout(3000);

  const uiChips = await chips.allInnerTexts();
  const server = (await history(anApi, conversationId)).find((m) => m.body === text);

  console.log(
    '[FR-5.5 replace] ui chips:',
    JSON.stringify(uiChips),
    '| server:',
    JSON.stringify(server?.reactions),
    '| wire:',
    JSON.stringify(wire),
  );

  expect(uiChips.length, 'one reaction per user — the UI must show exactly one chip').toBe(1);
  expect(server?.reactions ?? [], 'server must hold only haha').toEqual([
    { code: 'haha', count: 1, mine: true },
  ]);

  await an.context().close();
});

test('FR-5.5 · a reaction loaded from history after a reload', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-react-reload-${id}`, [BINH]);

  const text = `reload-${id}`;
  await openConversation(an, conversationId);
  await sendViaUi(an, text);
  await react(an, text, 'heart');
  await an.waitForTimeout(4000);

  const beforeReload = await chipsOf(an, text).allInnerTexts();

  await an.reload();
  await expect(an.getByPlaceholder('Message')).toBeVisible();
  await expect(bubble(an, text)).toBeVisible({ timeout: 15000 });

  const t0 = Date.now();
  let paint = -1;
  try {
    await expect(chipsOf(an, text)).toHaveCount(1, { timeout: 15000 });
    paint = Date.now() - t0;
  } catch {
    paint = -1;
  }
  const afterReload = await chipsOf(an, text).allInnerTexts();
  const server = (await history(anApi, conversationId)).find((m) => m.body === text);

  console.log(
    '[FR-5.5 reload] before:',
    JSON.stringify(beforeReload),
    '| after reload:',
    JSON.stringify(afterReload),
    `| ms to paint after bubble visible: ${paint}`,
    '| server:',
    JSON.stringify(server?.reactions),
  );

  expect(paint, 'a reaction from history must render after reload').toBeGreaterThanOrEqual(0);
  expect(afterReload.length).toBe(1);

  await an.context().close();
});

test('FR-5.5 · what the other user sees — live, after reload, or never', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-react-other-${id}`, [BINH]);

  const text = `other-${id}`;
  await openConversation(an, conversationId);
  await sendViaUi(an, text);

  const binh = await signedInPage(browser, BINH);
  const binhApi = apiFor(request, await tokenOf(binh));
  await openConversation(binh, conversationId);
  await expect(bubble(binh, text)).toBeVisible({ timeout: 20000 });
  await expect(chipsOf(binh, text)).toHaveCount(0);

  await react(an, text, 'heart');
  await expect(chipsOf(an, text)).toHaveCount(1, { timeout: 10000 });

  const t0 = Date.now();
  let live = -1;
  try {
    await expect(chipsOf(binh, text)).toHaveCount(1, { timeout: 20000 });
    live = Date.now() - t0;
  } catch {
    live = -1;
  }
  const liveChips = await chipsOf(binh, text).allInnerTexts();

  await binh.reload();
  await expect(binh.getByPlaceholder('Message')).toBeVisible();
  await expect(bubble(binh, text)).toBeVisible({ timeout: 20000 });
  let afterReloadSeen = false;
  try {
    await expect(chipsOf(binh, text)).toHaveCount(1, { timeout: 15000 });
    afterReloadSeen = true;
  } catch {
    afterReloadSeen = false;
  }
  const reloadChips = await chipsOf(binh, text).allInnerTexts();
  const binhServer = (await history(binhApi, conversationId)).find((m) => m.body === text);

  console.log(
    `[FR-5.5 other user] live ms: ${live} | live chips: ${JSON.stringify(liveChips)} | after reload seen: ${afterReloadSeen} ${JSON.stringify(reloadChips)} | binh's server view: ${JSON.stringify(binhServer?.reactions)}`,
  );

  expect(afterReloadSeen, 'the other user must see the reaction at least after a reload').toBeTruthy();
  // The live half needs a WebSocket the local stack does not run (ADR-004).
  // The reload half above is the part this machine can answer, and it is the
  // stronger of the two — it proves the reaction was stored and is rendered
  // from history. Set E2E_LIVE_PUSH=1 to assert the live half as well.
  if (LIVE_PUSH) {
    expect(live, 'the other user should see the reaction without reloading').toBeGreaterThanOrEqual(0);
  } else {
    test.info().annotations.push({
      type: 'not-asserted',
      description: `live propagation not checked: no WebSocket push locally (ADR-004). Observed ${live}ms.`,
    });
  }

  await an.context().close();
  await binh.context().close();
});

test('FR-5.5 · both users react — count matches rows stored', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-react-count-${id}`, [BINH]);

  const text = `count-${id}`;
  await openConversation(an, conversationId);
  await sendViaUi(an, text);

  const binh = await signedInPage(browser, BINH);
  const binhApi = apiFor(request, await tokenOf(binh));
  await openConversation(binh, conversationId);
  await expect(bubble(binh, text)).toBeVisible({ timeout: 20000 });

  await react(an, text, 'heart');
  await an.waitForTimeout(1500);
  await react(binh, text, 'heart');
  await an.waitForTimeout(4000);

  await an.reload();
  await expect(bubble(an, text)).toBeVisible({ timeout: 20000 });
  await an.waitForTimeout(2000);
  const anChips = await chipsOf(an, text).allInnerTexts();

  const anServer = (await history(anApi, conversationId)).find((m) => m.body === text);
  const binhServer = (await history(binhApi, conversationId)).find((m) => m.body === text);

  console.log(
    `[FR-5.5 count] MESSAGE_ID=${anServer?.id} an ui chips: ${JSON.stringify(anChips)} | an server: ${JSON.stringify(anServer?.reactions)} | binh server: ${JSON.stringify(binhServer?.reactions)}`,
  );

  expect(anServer?.reactions ?? []).toEqual([{ code: 'heart', count: 2, mine: true }]);
  expect(anChips.join(' ')).toContain('2');

  await an.context().close();
  await binh.context().close();
});

test('FR-5.6 · retract — what a reader sees', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-retract-${id}`, [BINH]);

  const text = `retract-${id}`;
  await openConversation(an, conversationId);
  await sendViaUi(an, text);

  const binh = await signedInPage(browser, BINH);
  const binhApi = apiFor(request, await tokenOf(binh));
  await openConversation(binh, conversationId);
  await expect(bubble(binh, text)).toBeVisible({ timeout: 20000 });

  const sent = (await history(anApi, conversationId)).find((m) => m.body === text);
  if (!sent) throw new Error('message not in history');

  // Is there any retract affordance in the UI at all?
  const uiRetract = await an
    .locator('button, [role="button"]')
    .filter({ hasText: /retract|delete|unsend|thu hồi|xoá|xóa/i })
    .count();

  console.log(`[FR-5.6] retract-looking controls in the sender's UI: ${uiRetract}`);

  const status = await anApi.status('put', `/conversations/${conversationId}/messages/${sent.id}`, {});

  console.log(`[FR-5.6] PUT (wrong verb probe) status: ${status}`);

  const patched = await an.request.fetch(`/api/v1/conversations/${conversationId}/messages/${sent.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${await tokenOf(an)}` },
    data: {},
  });

  console.log(`[FR-5.6] PATCH retract status: ${patched.status()} body: ${await patched.text()}`);
  expect(patched.ok(), 'retract must succeed for the sender').toBeTruthy();

  // Reader, live
  await binh.waitForTimeout(4000);
  const liveReaderText = await bubble(binh, text)
    .innerText()
    .catch(() => '<bubble gone>');
  const liveMarker = await binh.getByText('Message retracted').count();

  await binh.reload();
  await expect(binh.getByPlaceholder('Message')).toBeVisible();
  await binh.waitForTimeout(3000);
  const reloadMarker = await binh.getByText('Message retracted').count();
  // Exact, and inside the thread: the header above the bubbles carries the
  // conversation title, and this test names the group `qa-retract-<id>` and the
  // message `retract-<id>` — the title contains the body as a substring, so a
  // loose match reports the retracted body as still on screen when it is the
  // title that is (T11's reason 3, second half).
  const bodyStillVisible = await messageIn(binh, text).count();

  const readerHistory = (await history(binhApi, conversationId)).find((m) => m.id === sent.id);

  console.log(
    `[FR-5.6] live reader bubble: ${JSON.stringify(liveReaderText)} liveMarker=${liveMarker} | after reload marker=${reloadMarker} bodyVisible=${bodyStillVisible} | reader history row: ${JSON.stringify(readerHistory)} | MESSAGE_ID=${sent.id}`,
  );

  expect(reloadMarker, 'a reader must see a "retracted" marker').toBeGreaterThan(0);
  expect(bodyStillVisible, 'the retracted body must be gone for the reader').toBe(0);

  await an.context().close();
  await binh.context().close();
});

test('FR-5.1 · emoji and a ZWJ grapheme survive a reload', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-emoji-${id}`, [BINH]);

  const family = `emoji-${id} 👨‍👩‍👧‍👦 😀`;
  await openConversation(an, conversationId);
  await sendViaUi(an, family);

  await an.reload();
  await expect(an.getByPlaceholder('Message')).toBeVisible();
  await expect(bubble(an, `emoji-${id}`)).toBeVisible({ timeout: 20000 });
  const rendered = await bubble(an, `emoji-${id}`).locator('p').first().innerText();
  const server = (await history(anApi, conversationId)).find((m) => m.body.startsWith(`emoji-${id}`));

  console.log(
    `[FR-5.1] sent: ${JSON.stringify(family)} | rendered after reload: ${JSON.stringify(rendered)} | server body: ${JSON.stringify(server?.body)} | MESSAGE_ID=${server?.id}`,
  );

  expect(rendered).toBe(family);
  expect(server?.body).toBe(family);

  await an.context().close();
});
