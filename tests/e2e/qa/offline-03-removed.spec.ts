import { expect, test } from '@playwright/test';
import {
  AN,
  BINH,
  apiFor,
  conversationList,
  findUser,
  groupWith,
  messageIn,
  runId,
  signedInPage,
  tokenOf,
} from '@e2e/support/fixtures';
import { conversationNamed } from '@e2e/qa/ui-support';
import { allIdb, cachedThread, dumpIdb, send } from '@e2e/qa/offline-support';

/**
 * Plan §2 item 3 / D-119: "Removed from a group while away → that group and
 * its messages are gone from B's list and from B's IndexedDB."
 */
test('item 3: removed from a group while away, the group is gone from the UI and from IndexedDB', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const name = `qa-off3-${id}`;
  const conv = await groupWith(anApi, name, [BINH]);
  const body = `off3-${id}-secret`;
  await send(anApi, conv, body);

  const b1 = await signedInPage(browser, BINH);
  const ctxB = b1.context();
  await conversationNamed(b1, name).click();
  await expect(messageIn(b1, body)).toBeVisible();
  await b1.getByRole('link', { name: 'Chats' }).click();
  await expect(conversationNamed(b1, name)).toBeVisible();
  // Sanity: the inspection can see the cached group and its message before the removal.
  await expect
    .poll(
      async () => {
        const d = await allIdb(b1);
        return { conv: d.includes(conv), name: d.includes(name), body: d.includes(body) };
      },
      { timeout: 10_000 },
    )
    .toEqual({ conv: true, name: true, body: true });
  await b1.close();

  // --- removed while away --------------------------------------------------
  const binhUser = await findUser(anApi, BINH);
  expect(await anApi.del(`/conversations/${conv}/members/${binhUser.id}`)).toBeLessThan(300);

  const b2 = await ctxB.newPage();
  await b2.goto('/');
  await expect(conversationList(b2)).toBeVisible();
  await expect(conversationNamed(b2, name), 'group gone from the list').toHaveCount(0, {
    timeout: 10_000,
  });

  const t = Date.now();
  let last: Record<string, string> = {};
  const gone = await expect
    .poll(
      async () => {
        last = await dumpIdb(b2);
        const d = Object.values(last).join('\n');
        return { conv: d.includes(conv), name: d.includes(name), body: d.includes(body) };
      },
      { timeout: 10_000 },
    )
    .toEqual({ conv: false, name: false, body: false })
    .then(
      () => true,
      (e: unknown) => e,
    );
  const hits = Object.entries(last).map(([db, v]) => {
    const i = v.indexOf(conv);
    return `${db}: conv@${i} ${i >= 0 ? v.slice(Math.max(0, i - 200), i + 200) : ''} body@${v.indexOf(body)}`;
  });
  console.log(`[item3] IndexedDB after ${Date.now() - t}ms: ${hits.join('\n')}`);

  // And a reload after that must not bring it back from the cache.
  await b2.reload();
  await expect(conversationList(b2)).toBeVisible();
  await b2.waitForTimeout(500);
  const afterReload = await conversationNamed(b2, name).count();
  console.log(`[item3] group rows after reload: ${afterReload}`);
  if (gone !== true) throw gone;
  expect(afterReload).toBe(0);

  // Direct navigation to the removed group must not render its cached messages.
  await b2.goto(`/c/${conv}`);
  await b2.waitForTimeout(1500);
  expect(await messageIn(b2, body).count(), 'cached message of a removed group').toBe(0);
});

test('item 3 (deep link): removed while away, reopening straight into the group shows none of its cached messages', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const name = `qa-off3d-${id}`;
  const conv = await groupWith(anApi, name, [BINH]);
  const body = `off3d-${id}-secret`;
  await send(anApi, conv, body);

  const b1 = await signedInPage(browser, BINH);
  const ctxB = b1.context();
  await conversationNamed(b1, name).click();
  await expect(messageIn(b1, body)).toBeVisible();
  // The `messages` store: this test is about a *cached message* surviving a
  // removal, and the newest body is also the row's preview, so `allIdb` would
  // let it start before the history was ever saved (T30).
  await expect.poll(async () => (await cachedThread(b1)).includes(body), { timeout: 10_000 }).toBe(true);
  await b1.close();

  const binhUser = await findUser(anApi, BINH);
  expect(await anApi.del(`/conversations/${conv}/members/${binhUser.id}`)).toBeLessThan(300);

  const b2 = await ctxB.newPage();
  const seen: number[] = [];
  const t0 = Date.now();
  await b2.goto(`/c/${conv}`);
  // Sample for 4s: was the removed group's cached message ever on screen?
  for (let i = 0; i < 40; i++) {
    if ((await messageIn(b2, body).count()) > 0) seen.push(Date.now() - t0);
    await b2.waitForTimeout(100);
  }
  const stillShown = await messageIn(b2, body).count();
  let inIdb = true;
  await expect
    .poll(async () => (inIdb = (await allIdb(b2)).includes(body)), { timeout: 10_000 })
    .toBe(false)
    .catch(() => undefined);
  console.log(
    `[item3 deep] cached message visible at samples(ms)=${JSON.stringify(seen.slice(0, 5))}…(${seen.length}/40); ` +
      `after 4s shown=${stillShown}; still in IndexedDB after 10s=${inIdb}`,
  );
  expect(stillShown, 'after the server refused, the cached message must not stay on screen').toBe(0);
  expect(inIdb, 'removed group purged from IndexedDB').toBe(false);
});
