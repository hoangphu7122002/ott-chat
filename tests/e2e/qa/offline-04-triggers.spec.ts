import { expect, test } from '@playwright/test';
import { AN, BINH, apiFor, groupWith, messageIn, runId, signedInPage, tokenOf } from '@e2e/support/fixtures';
import { conversationNamed } from '@e2e/qa/ui-support';
import { recordApi, send } from '@e2e/qa/offline-support';

/**
 * Plan T3 / D-119: sync runs "on `online`, on `visibilitychange` to visible"
 * (socket reconnect is CANNOT TEST LOCALLY: no live push). There is no
 * WebSocket push locally, so a message sent while B sits on the page can only
 * reach B's screen through `/sync`.
 */
test('item 2 trigger: going back online runs /sync and shows what arrived while offline', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const name = `qa-off4o-${id}`;
  const conv = await groupWith(anApi, name, [BINH]);
  await send(anApi, conv, `off4o-${id}-first`);

  const b = await signedInPage(browser, BINH);
  await conversationNamed(b, name).click();
  await expect(messageIn(b, `off4o-${id}-first`)).toBeVisible();
  await b.waitForTimeout(1500);

  await b.context().setOffline(true);
  await send(anApi, conv, `off4o-${id}-while-offline`);
  const log = recordApi(b);
  const t = Date.now();
  await b.context().setOffline(false);
  await expect(messageIn(b, `off4o-${id}-while-offline`), 'arrives after `online`').toBeVisible({
    timeout: 10_000,
  });
  const sync = log.filter((e) => e.path.startsWith('/api/v1/sync'));
  console.log(`[trigger online] shown after ${Date.now() - t}ms; api: ${log.map((e) => e.path).join(' | ')}`);
  expect(sync.length, '/sync after online').toBeGreaterThan(0);
});

test('item 2 trigger: tab becoming visible runs /sync and shows what arrived while hidden', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const name = `qa-off4v-${id}`;
  const conv = await groupWith(anApi, name, [BINH]);
  await send(anApi, conv, `off4v-${id}-first`);

  const b = await signedInPage(browser, BINH);
  await conversationNamed(b, name).click();
  await expect(messageIn(b, `off4v-${id}-first`)).toBeVisible();
  await b.waitForTimeout(1500);

  const setVisibility = (state: 'hidden' | 'visible') =>
    b.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { value: s, configurable: true });
      Object.defineProperty(document, 'hidden', { value: s === 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await setVisibility('hidden');
  await send(anApi, conv, `off4v-${id}-while-hidden`);
  const log = recordApi(b);
  const t = Date.now();
  await setVisibility('visible');
  await expect(messageIn(b, `off4v-${id}-while-hidden`), 'arrives after visible').toBeVisible({
    timeout: 10_000,
  });
  const sync = log.filter((e) => e.path.startsWith('/api/v1/sync'));
  console.log(
    `[trigger visible] shown after ${Date.now() - t}ms; api: ${log.map((e) => e.path).join(' | ')}`,
  );
  expect(sync.length, '/sync after visibilitychange').toBeGreaterThan(0);
});
