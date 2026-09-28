import { expect, test } from '@playwright/test';
import type { APIRequestContext, Browser } from '@playwright/test';
import {
  AN,
  BINH,
  apiFor,
  groupWith,
  messageIn,
  runId,
  signIn,
  signedInPage,
  tokenOf,
} from '@e2e/support/fixtures';
import { conversationNamed } from '@e2e/qa/ui-support';
import {
  CONVERSATIONS_OR_MESSAGES,
  allIdb,
  cachedThread,
  delay,
  hold,
  recordApi,
  send,
} from '@e2e/qa/offline-support';
import type { NetEntry } from '@e2e/qa/offline-support';

/**
 * Plan §2 item 1 / D-119: "Reload `/` and a conversation: the list and the last
 * messages render before any `/conversations` or `/messages` response".
 */
async function world(browser: Browser, request: APIRequestContext, tag: string) {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const name = `qa-${tag}-${id}`;
  const conv = await groupWith(anApi, name, [BINH]);
  const bodies: string[] = [];
  for (let i = 0; i < 3; i++) {
    const b = `${tag}-${id}-m${i}`;
    bodies.push(b);
    await send(anApi, conv, b);
  }
  const binh = await signedInPage(browser, BINH);
  await expect(conversationNamed(binh, name)).toBeVisible({ timeout: 10_000 });
  return { binh, name, conv, bodies };
}

const answered = (log: NetEntry[]) =>
  log.filter((e) => CONVERSATIONS_OR_MESSAGES.test(e.url) && e.answeredAt !== undefined).map((e) => e.path);

test('item 1a: reload / paints the list from cache while /conversations is held', async ({
  browser,
  request,
}) => {
  const { binh, name } = await world(browser, request, 'off1a');
  await expect.poll(async () => (await allIdb(binh)).includes(name), { timeout: 10_000 }).toBe(true);

  const log = recordApi(binh);
  const h = await hold(binh, CONVERSATIONS_OR_MESSAGES);
  const t0 = Date.now();
  await binh.goto('/');
  await expect(conversationNamed(binh, name), 'list from cache while /conversations is held').toBeVisible({
    timeout: 5_000,
  });
  const ms = Date.now() - t0;
  await expect(binh.getByText('Loading conversations…')).toHaveCount(0);
  console.log(
    `[item1a] / painted in ${ms}ms; held=${h.held.length}; answered=${JSON.stringify(answered(log))}`,
  );
  expect(answered(log), 'no /conversations or /messages response may have arrived').toEqual([]);
  await h.release();
});

test('item 1b: reload a conversation paints its last messages from cache while /messages is held', async ({
  browser,
  request,
}) => {
  const { binh, conv, name, bodies } = await world(browser, request, 'off1b');
  // In-app navigation into the conversation (no reload), then wait for the cache to hold it.
  await conversationNamed(binh, name).click();
  for (const b of bodies) await expect(messageIn(binh, b)).toBeVisible();
  // `allIdb` would answer `true` here the moment the *list* is written: the
  // newest body is also the row's preview, so the probe passed before the
  // history had been saved and the hold below then had nothing to paint from.
  // `cachedThread` asks the `messages` store, which is what this waits for.
  await expect
    .poll(async () => (await cachedThread(binh)).includes(bodies[2]!), { timeout: 10_000 })
    .toBe(true);

  const log = recordApi(binh);
  const h = await hold(binh, CONVERSATIONS_OR_MESSAGES);
  const t0 = Date.now();
  await binh.goto(`/c/${conv}`);
  for (const b of bodies) {
    await expect(messageIn(binh, b), 'last messages from cache while /messages is held').toBeVisible({
      timeout: 5_000,
    });
  }
  const ms = Date.now() - t0;
  console.log(
    `[item1b] /c/:id painted in ${ms}ms; held=${h.held.length}; answered=${JSON.stringify(answered(log))}`,
  );
  expect(answered(log)).toEqual([]);
  await h.release();
});

test('item 1c: after reloading a conversation, reload / still paints the list from cache', async ({
  browser,
  request,
}) => {
  const { binh, conv, name, bodies } = await world(browser, request, 'off1c');
  await expect.poll(async () => (await allIdb(binh)).includes(name), { timeout: 10_000 }).toBe(true);
  // The user reloads while reading a conversation (plan item 1: "reload / and a conversation").
  await binh.goto(`/c/${conv}`);
  for (const b of bodies) await expect(messageIn(binh, b)).toBeVisible();
  await binh.waitForTimeout(2000); // past any write-through debounce
  const cacheHasList = (await allIdb(binh)).includes(name);
  console.log(`[item1c] after reload of /c/:id, IndexedDB still holds the list entry: ${cacheHasList}`);

  const log = recordApi(binh);
  const h = await hold(binh, CONVERSATIONS_OR_MESSAGES);
  const t0 = Date.now();
  await binh.goto('/');
  const shown = await conversationNamed(binh, name)
    .waitFor({ timeout: 5_000 })
    .then(
      () => Date.now() - t0,
      () => -1,
    );
  const loading = await binh.getByText('Loading conversations…').count();
  console.log(
    `[item1c] list painted: ${shown}ms (-1 = not within 5s); "Loading conversations…" count=${loading}; answered=${JSON.stringify(answered(log))}`,
  );
  expect(cacheHasList, 'cached list must survive reloading into a conversation').toBe(true);
  expect(shown, 'list from cache while /conversations is held').toBeGreaterThanOrEqual(0);
  await h.release();
});

test('item 1 timing: first paint of the list, cached vs no cache, with /conversations delayed 1500ms', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const name = `qa-off1t-${id}`;
  await groupWith(anApi, name, [BINH]);

  // Before (D-119: "no IndexedDB → the app behaves exactly as before").
  const ctxOld = await browser.newContext();
  await ctxOld.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true });
  });
  const old = await ctxOld.newPage();
  await signIn(old, BINH);
  await expect(conversationNamed(old, name)).toBeVisible({ timeout: 10_000 });

  const cached = await signedInPage(browser, BINH);
  await expect(conversationNamed(cached, name)).toBeVisible({ timeout: 10_000 });
  await expect.poll(async () => (await allIdb(cached)).includes(name), { timeout: 10_000 }).toBe(true);

  const measure = async (p: typeof old) => {
    await delay(p, CONVERSATIONS_OR_MESSAGES, 1500);
    const samples: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t = Date.now();
      await p.goto('/');
      await expect(conversationNamed(p, name)).toBeVisible({ timeout: 10_000 });
      samples.push(Date.now() - t);
    }
    return samples;
  };
  const before = await measure(old);
  const after = await measure(cached);
  console.log(`[item1 timing] no cache: ${before.join(',')}ms; cached: ${after.join(',')}ms`);
  expect(Math.max(...after), 'cached first paint must not wait for the 1500ms /conversations').toBeLessThan(
    1500,
  );
  expect(Math.min(...before), 'sanity: without cache the list waits for the network').toBeGreaterThanOrEqual(
    1500,
  );
});
