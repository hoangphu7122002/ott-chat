import { test, expect } from '@playwright/test';
import { apiFor, PASSWORD, AN, runId, signedInPage, tokenOf } from '@e2e/support/fixtures';

/** stats-04:52 exact shape (seeded An, never signs out): after sign-in from a deep link, does the history converge? */
test('P12 deep link sign-in, seeded user: history renders, and when', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const cid = (
    (await api.post('/conversations', { kind: 'group', name: `qa-priv-dl-${id}`, memberIds: [] })) as {
      id: string;
    }
  ).id;
  await api.post(`/conversations/${cid}/messages`, {
    kind: 'text',
    body: `deeplink-${id}`,
    clientMsgId: crypto.randomUUID(),
  });
  const page = await (await browser.newContext()).newPage();
  const log: string[] = [];
  const t0 = Date.now();
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/'))
      log.push(
        `${Date.now() - t0}ms ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.replace(cid, 'CID')}${new URL(r.url()).search}`,
      );
  });
  page.on('websocket', () => log.push(`${Date.now() - t0}ms ws open`));
  await page.goto(`/c/${cid}`);
  await page.getByLabel('Email').fill(AN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  const t1 = Date.now();
  let at = -1;
  while (Date.now() - t1 < 10000) {
    if ((await page.getByText(`deeplink-${id}`).count()) > 0) {
      at = Date.now() - t1;
      break;
    }
    await page.waitForTimeout(100);
  }
  console.log(
    `[P12] rendered ${at}ms after shell; main=${JSON.stringify((await page.locator('main').innerText()).slice(0, 80))}\n  ${log.join('\n  ')}`,
  );
  expect(at, 'deep-linked history never rendered').toBeGreaterThanOrEqual(0);
});
