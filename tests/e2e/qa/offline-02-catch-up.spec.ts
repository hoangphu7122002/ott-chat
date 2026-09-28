import { expect, test } from '@playwright/test';
import {
  AN,
  BINH,
  apiFor,
  groupWith,
  messageIn,
  runId,
  signedInPage,
  thread,
  tokenOf,
} from '@e2e/support/fixtures';
import { chipsOf, conversationNamed } from '@e2e/qa/ui-support';
import { MESSAGES, cachedThread, hold, react, recordApi, retract, send } from '@e2e/qa/offline-support';

/**
 * Plan §2 item 2 / FR-9.3 / D-119: "device B is closed, A sends 3 messages,
 * retracts one older message and reacts to another. B reopens: all of it
 * shows, and the network log shows `/sync` and no full history refetch."
 *
 * The retracted and reacted messages are deliberately older than the newest
 * page (55 messages of history, page = 50): re-reading the newest page cannot
 * correct them, only `/sync` can.
 */
for (const mode of ['natural', 'messages-held'] as const) {
  test(`item 2 (${mode}): B reopens after being closed and catches up via /sync`, async ({
    browser,
    request,
  }) => {
    test.setTimeout(120_000);
    const id = runId();
    const an = await signedInPage(browser, AN);
    const anToken = await tokenOf(an);
    const anApi = apiFor(request, anToken);
    const name = `qa-off2-${id}`;
    const conv = await groupWith(anApi, name, [BINH]);
    const toRetract = await send(anApi, conv, `off2-${id}-old-retract`);
    const toReact = await send(anApi, conv, `off2-${id}-old-react`);
    for (let i = 0; i < 53; i++) await send(anApi, conv, `off2-${id}-fill${i}`);

    // --- B reads the whole conversation once, so it is cached --------------
    const b1 = await signedInPage(browser, BINH);
    const ctxB = b1.context();
    await conversationNamed(b1, name).click();
    await expect(messageIn(b1, `off2-${id}-fill52`)).toBeVisible();
    for (let i = 0; i < 5 && (await messageIn(b1, `off2-${id}-old-retract`).count()) === 0; i++) {
      const more = b1.getByRole('button', { name: 'Load older messages' });
      if (await more.count()) await more.click();
      await b1.waitForTimeout(500);
    }
    await expect(messageIn(b1, `off2-${id}-old-retract`)).toBeAttached();
    await expect
      .poll(
        async () => {
          const d = await cachedThread(b1);
          return d.includes(`off2-${id}-old-retract`) && d.includes(`off2-${id}-fill52`);
        },
        { timeout: 10_000 },
      )
      .toBe(true);
    await b1.close(); // device B is closed; its context (and IndexedDB) stays

    // --- while B is away --------------------------------------------------
    const fresh: string[] = [];
    for (let i = 0; i < 3; i++) {
      fresh.push(`off2-${id}-new${i}`);
      await send(anApi, conv, fresh[i]!);
    }
    expect(await retract(request, anToken, conv, toRetract.id)).toBeLessThan(300);
    expect(await react(request, anToken, conv, toReact.id, 'heart')).toBeLessThan(300);

    // --- B reopens ----------------------------------------------------------
    const b2 = await ctxB.newPage();
    const log = recordApi(b2);
    const held = mode === 'messages-held' ? await hold(b2, MESSAGES) : null;
    await b2.goto('/');
    await expect(conversationNamed(b2, name)).toBeVisible();
    await expect
      .poll(() => log.filter((e) => e.path.startsWith('/api/v1/sync') && e.answeredAt).length, {
        timeout: 10_000,
      })
      .toBeGreaterThan(0);
    await b2.waitForTimeout(1000);
    const msgsOnList = log.filter((e) => MESSAGES.test(e.url)).map((e) => e.path);

    await conversationNamed(b2, name).click();
    // `getByTestId('message-pane')` was the thread pane before the redesign; the
    // shell gives the thread a landmark instead — `<section aria-label="Conversation">`,
    // which `thread()` asks for. Scoping is still the point: the list pane beside
    // it repeats the newest body as a preview line (T14).
    const pane = thread(b2);
    for (const f of fresh)
      await expect(messageIn(b2, f), `new message ${f}`).toBeVisible({ timeout: 10_000 });
    await expect(messageIn(b2, `off2-${id}-old-retract`), 'retracted older message body gone').toHaveCount(
      0,
      {
        timeout: 10_000,
      },
    );
    await expect(pane.getByText('Message retracted'), 'retracted marker').toHaveCount(1);
    // The reaction is a **pill** on that bubble now, not loose text under it:
    // `toContainText('❤️ 1')` read the bubble's whole text, which after the
    // redesign renders as `…old-react❤️1` — emoji and count are adjacent
    // elements with no whitespace between them, so the space in the expected
    // string is a styling assumption. `chipsOf` asks for the control and its
    // accessible name, which is the summary a reader actually hears and the
    // thing FR-5.5 is about (T24, `ui-support.ts`).
    const reacted = chipsOf(b2, `off2-${id}-old-react`);
    await expect(reacted, 'reaction on older message').toHaveCount(1, { timeout: 10_000 });
    await expect(reacted, 'one heart, from the other user').toHaveAccessibleName('heart 1');
    await b2.waitForTimeout(1000);

    const syncCalls = log.filter((e) => e.path.startsWith('/api/v1/sync')).map((e) => e.path);
    const msgCalls = log.filter((e) => MESSAGES.test(e.url)).map((e) => e.path);
    const olderPages = msgCalls.filter((p) => p.includes('before='));
    console.log(
      `[item2 ${mode}] sync=${JSON.stringify(syncCalls)} messagesOnList=${JSON.stringify(msgsOnList)} ` +
        `messagesTotal=${JSON.stringify(msgCalls)} held=${held?.held.length ?? 0}`,
    );
    console.log(`[item2 ${mode}] all api: ${log.map((e) => `${e.method} ${e.path}`).join(' | ')}`);
    expect(syncCalls.length, '/sync was called').toBeGreaterThan(0);
    expect(msgsOnList, 'no /messages fetch while on the list').toEqual([]);
    expect(olderPages, 'no older-page (?before=) history refetch').toEqual([]);
    // Opening a conversation revalidates its newest page (plan T3); StrictMode in dev issues it twice.
    // Anything else — another conversation, an older page — would be a history refetch.
    expect(
      msgCalls.filter((p) => p !== `/api/v1/conversations/${conv}/messages?limit=50`),
      'only the newest-page revalidation of the opened conversation',
    ).toEqual([]);
    expect(msgCalls.length, 'StrictMode double at most').toBeLessThanOrEqual(2);
    await held?.release();
  });
}

test('item 2 (paging): 130 messages while away, /sync loops past one page and B shows the newest', async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const name = `qa-off2p-${id}`;
  const conv = await groupWith(anApi, name, [BINH]);
  await send(anApi, conv, `off2p-${id}-seed`);

  const b1 = await signedInPage(browser, BINH);
  const ctxB = b1.context();
  await conversationNamed(b1, name).click();
  await expect(messageIn(b1, `off2p-${id}-seed`)).toBeVisible();
  await expect
    // The `messages` store, not the whole cache: the seed message is also the
    // conversation row's preview, so `allIdb` answered before the history was
    // saved and B reopened with an empty thread cache (T30).
    .poll(async () => (await cachedThread(b1)).includes(`off2p-${id}-seed`), { timeout: 10_000 })
    .toBe(true);
  await b1.close();

  for (let i = 0; i < 130; i++) await send(anApi, conv, `off2p-${id}-n${i}`);

  const b2 = await ctxB.newPage();
  const log = recordApi(b2);
  const held = await hold(b2, MESSAGES); // only /sync can deliver
  await b2.goto(`/c/${conv}`);
  await expect(messageIn(b2, `off2p-${id}-n129`), 'newest message via /sync paging').toBeVisible({
    timeout: 15_000,
  });
  const syncs = log.filter((e) => e.path.startsWith('/api/v1/sync')).map((e) => e.path);
  console.log(`[item2 paging] sync calls=${JSON.stringify(syncs)}`);
  expect(syncs.length).toBeGreaterThanOrEqual(2);
  await held.release();
});
