import { expect, test } from '@playwright/test';
import { apiFor, groupWith, runId, signedInPage, tokenOf, AN, BINH } from '@e2e/support/fixtures';

/** Does removing a reaction hard-delete the row? (NFR-10 says soft delete only.) */
test('aside · reaction removal: hard or soft delete', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anToken = await tokenOf(an);
  const anApi = apiFor(request, anToken);
  const conversationId = await groupWith(anApi, `qa-soft-${id}`, [BINH]);
  const sent = (await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: `soft-${id}`,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };

  const url = `/api/v1/conversations/${conversationId}/messages/${sent.id}/reactions`;
  const h = { Authorization: `Bearer ${anToken}` };
  expect((await request.put(url, { headers: h, data: { code: 'heart' } })).status()).toBe(204);
  expect((await request.delete(url, { headers: h })).status()).toBe(204);

  console.log(`[SOFT] MESSAGE_ID=${sent.id}`);

  await an.context().close();
});
