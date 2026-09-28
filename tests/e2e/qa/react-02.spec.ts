import { test } from '@playwright/test';
import { apiFor, groupWith, history, runId, signedInPage, tokenOf, AN, BINH } from '@e2e/support/fixtures';

/** Raw-wire probe: exactly what the reaction endpoints answer, and what lands in chat.reactions. */
test('FR-5.5 · raw wire: PUT reactions with {code} vs {reaction}', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anToken = await tokenOf(an);
  const anApi = apiFor(request, anToken);
  const conversationId = await groupWith(anApi, `qa-raw-${id}`, [BINH]);

  const sent = (await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: `raw-${id}`,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };

  const url = `/api/v1/conversations/${conversationId}/messages/${sent.id}/reactions`;
  const h = { Authorization: `Bearer ${anToken}`, 'content-type': 'application/json' };

  const withCode = await request.put(url, { headers: h, data: { code: 'heart' } });

  console.log(`[RAW] PUT {"code":"heart"} -> ${withCode.status()} ${await withCode.text()}`);

  const withReaction = await request.put(url, { headers: h, data: { code: 'heart' } });

  console.log(`[RAW] PUT {"reaction":"heart"} -> ${withReaction.status()} ${await withReaction.text()}`);

  const after = (await history(anApi, conversationId)).find((m) => m.id === sent.id);

  console.log(`[RAW] history after {"reaction":"heart"}: ${JSON.stringify(after)}`);

  const withChar = await request.put(url, { headers: h, data: { code: '❤️' } });

  console.log(`[RAW] PUT {"reaction":"❤️"} -> ${withChar.status()} ${await withChar.text()}`);

  const del = await request.delete(url, { headers: h });

  console.log(`[RAW] DELETE -> ${del.status()} ${await del.text()}`);

  const afterDelete = (await history(anApi, conversationId)).find((m) => m.id === sent.id);

  console.log(`[RAW] history after DELETE: ${JSON.stringify(afterDelete)}`);

  // Re-set so a DB row exists to inspect.
  await request.put(url, { headers: h, data: { code: 'heart' } });
  const binh = await signedInPage(browser, BINH);
  const binhToken = await tokenOf(binh);
  const binhPut = await request.put(url, {
    headers: { Authorization: `Bearer ${binhToken}`, 'content-type': 'application/json' },
    data: { code: 'heart' },
  });

  console.log(`[RAW] binh PUT {"reaction":"heart"} -> ${binhPut.status()} ${await binhPut.text()}`);

  const both = (await history(anApi, conversationId)).find((m) => m.id === sent.id);

  console.log(`[RAW] an's view with two reactors: ${JSON.stringify(both?.reactions)}`);

  console.log(`[RAW] MESSAGE_ID=${sent.id} CONVERSATION_ID=${conversationId}`);

  await an.context().close();
  await binh.context().close();
});
