import { expect, test } from '@playwright/test';
import { AN, BINH, apiFor, findUser, runId, signedInPage, tokenOf, messageIn } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';
import { BINH_ID, rawFor, rows, sql } from './groups-support';

/*
 * `messageIn(page, body)` rather than `page.getByText(body)`: since T1 the
 * conversation list stays beside the thread and previews the last message, so
 * a bare getByText matches the preview AND the bubble and fails strict mode —
 * a failure that reads like a missing message and is not one (T11's reason 3;
 * repaired across the qa suite by T24). It scopes to the thread landmark.
 */

interface Conv {
  readonly id: string;
}
interface Msg {
  readonly seq: number;
}

async function send(api: Api, convId: string, body: string): Promise<Msg> {
  return (await api.post(`/conversations/${convId}/messages`, {
    clientMsgId: crypto.randomUUID(),
    kind: 'text',
    body,
  })) as Msg;
}

/**
 * FR-2.4 "A3 only; the removed user receives no further messages **immediately**
 * — the check reads the chat service's own table, with no replication lag"
 */
test('FR-2.4 a removed member receives no further messages, immediately', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhApi = apiFor(request, await tokenOf(binh));
  const binhRaw = rawFor(request, await tokenOf(binh));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa4-rm-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  // Binh is watching the conversation with a live socket.
  await binh.goto(`/c/${conv.id}`);
  await send(anApi, conv.id, `pre-removal-${id}`);
  await expect(messageIn(binh, `pre-removal-${id}`), 'sanity: Binh is receiving').toBeVisible({
    timeout: 10_000,
  });

  // --- the removal, then a message with no pause in between ----------------
  const removeStatus = await anApi.del(`/conversations/${conv.id}/members/${binhUser.id}`);
  await send(anApi, conv.id, `post-removal-${id}`);

  const dbRow = rows(
    `select role, deleted_at is null as active from chat.conversation_members where conversation_id='${conv.id}' and user_id='${BINH_ID}'`,
  );
  console.log(`[FR-2.4] DELETE member -> ${removeStatus}; db row=${JSON.stringify(dbRow)}`);
  expect(removeStatus, 'owner removing a member').toBeLessThan(300);

  // 1. The stored data must say Binh is out.
  expect(dbRow[0]?.[1], 'membership row must be soft-deleted (NFR-10)').toBe('f');

  // 2. The REST read must be refused (or at least must not carry the message).
  const histResponse = await binhRaw('get', `/conversations/${conv.id}/messages?limit=50`);
  const histStatus = histResponse.status();
  const histBody = await histResponse.text();
  console.log(`[FR-2.4] removed member GET messages -> ${histStatus} ${histBody.slice(0, 300)}`);
  expect(histBody, 'a removed member must not be able to read a later message').not.toContain(
    `post-removal-${id}`,
  );
  expect(histStatus, 'a removed member reading the conversation').toBe(403);

  // 3. The live socket must not deliver it either. Give it a generous window:
  //    if it arrives at all, "immediately" has been missed.
  await binh.waitForTimeout(3000);
  await expect(
    messageIn(binh, `post-removal-${id}`),
    'a removed member must not receive a message over the socket',
  ).toHaveCount(0);

  // 4. And the conversation must be gone from Binh's list.
  const list = (await binhApi.get('/conversations')) as { name: string | null }[];
  expect(
    list.map((c) => c.name),
    'a group I was removed from must leave my list (FR-2.2)',
  ).not.toContain(`qa4-rm-${id}`);
});

/** FR-2.4 "A3 only" — a Member removing someone else is covered in probe 01; here, the Owner. */
test('FR-2.4 the owner cannot be silently removed by themselves leaving the group ownerless', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const binhUser = await findUser(anApi, BINH);

  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa4-self-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  const anRaw = rawFor(request, await tokenOf(an));
  const selfRemove = await anRaw(
    'delete',
    `/conversations/${conv.id}/members/00000000-0000-4000-8000-00000000000a`,
  );
  const owner = sql(`select owner_id from chat.conversations where id='${conv.id}'`);
  const ownerStillMember = sql(
    `select count(*) from chat.conversation_members where conversation_id='${conv.id}' and user_id='00000000-0000-4000-8000-00000000000a' and deleted_at is null`,
  );
  console.log(
    `[FR-2.5 owner-self-remove] status=${selfRemove.status()} body=${(await selfRemove.text()).slice(0, 200)} owner_id=${owner} owner_active=${ownerStillMember}`,
  );

  // FR-2.5: "an A3 must transfer ownership first". Removing yourself is leaving.
  expect(
    selfRemove.status(),
    'an Owner leaving before transferring ownership must be refused',
  ).toBeGreaterThanOrEqual(400);
  expect(ownerStillMember, 'the owner must still be a member after the refusal').toBe('1');
});
