import { expect, test } from '@playwright/test';
import { apiFor, groupWith, runId, signedInPage, tokenOf, AN, BINH, messageIn } from '@e2e/support/fixtures';
import { chipsOf } from './ui-support';

/** Does a live channel exist locally? Logs WebSocket opens/frames/closes on the reader while the other user reacts. */
test('probe · websocket traffic on a reader while a reaction lands', async ({ browser, request }) => {
  test.setTimeout(90000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anToken = await tokenOf(an);
  const anApi = apiFor(request, anToken);
  const conversationId = await groupWith(anApi, `qa-ws-${id}`, [BINH]);
  const text = `ws-${id}`;
  const sent = (await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: text,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };

  const binh = await (await browser.newContext()).newPage();
  const t0 = Date.now();
  const log: string[] = [];
  binh.on('websocket', (ws) => {
    log.push(`+${Date.now() - t0} open ${ws.url().replace(/token=[^&]+/, 'token=…')}`);
    ws.on('framereceived', (f) => log.push(`+${Date.now() - t0} rx ${String(f.payload).slice(0, 160)}`));
    ws.on('framesent', (f) => log.push(`+${Date.now() - t0} tx ${String(f.payload).slice(0, 120)}`));
    ws.on('close', () => log.push(`+${Date.now() - t0} close`));
    ws.on('socketerror', (e) => log.push(`+${Date.now() - t0} error ${e}`));
  });
  const { signIn } = await import('@e2e/support/fixtures');
  await signIn(binh, BINH);
  await binh.goto(`/c/${conversationId}`);
  // Scoped to the thread pane and exact: since T1 the list pane stays beside
  // the thread and previews the same body, so a bare getByText matches both.
  await expect(messageIn(binh, text)).toBeVisible({ timeout: 20000 });
  await binh.waitForTimeout(3000);
  log.push(`+${Date.now() - t0} --- an reacts`);
  expect(
    (
      await request.put(`/api/v1/conversations/${conversationId}/messages/${sent.id}/reactions`, {
        headers: { Authorization: `Bearer ${anToken}` },
        data: { code: 'heart' },
      })
    ).status(),
  ).toBe(204);
  let seen = -1;
  const tR = Date.now();
  try {
    await expect(chipsOf(binh, text)).toHaveCount(1, { timeout: 40000 });
    seen = Date.now() - tR;
  } catch {
    /* */
  }

  console.log(`[WS] reader saw reaction live after ${seen}ms\n${log.join('\n')}`);
  await an.context().close();
  await binh.context().close();
});
