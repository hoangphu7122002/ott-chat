import { expect, test } from '@playwright/test';
import { AN, BINH, apiFor, findUser, runId, signedInPage, tokenOf } from '@e2e/support/fixtures';
import { AN_ID, BINH_ID, CHI, CHI_ID, type MemberRow, rawFor, rows, sql } from './groups-support';

interface Conv {
  readonly id: string;
}

/**
 * FR-2.7 "Roles: Owner / Member — A Member cannot call group admin APIs".
 * After a transfer, does the *recorded* role still describe who holds the
 * rights? Two records carry it: `chat.conversations.owner_id` and
 * `chat.conversation_members.role`.
 */
test('FR-2.7 the recorded role matches who actually holds owner rights', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const anRaw = rawFor(request, await tokenOf(an));
  const binhRaw = rawFor(request, await tokenOf(binh));

  const binhUser = await findUser(anApi, BINH);
  const chiUser = await findUser(anApi, CHI);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa7r-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });
  await anApi.post(`/conversations/${conv.id}/members`, { userId: chiUser.id });

  await anRaw('post', `/conversations/${conv.id}/owner`, { userId: BINH_ID });

  const dto = (await anApi.get(`/conversations/${conv.id}/members`)) as { items: MemberRow[] };
  const dtoRole = Object.fromEntries(dto.items.map((m) => [m.userId, m.role]));
  const dbRole = Object.fromEntries(
    rows(
      `select user_id, role from chat.conversation_members where conversation_id='${conv.id}' and deleted_at is null`,
    ),
  );
  const ownerCol = sql(`select owner_id from chat.conversations where id='${conv.id}'`);
  console.log(`[FR-2.7 after transfer] owner_id=${ownerCol}`);
  console.log(`[FR-2.7 after transfer] GET members roles=${JSON.stringify(dtoRole)}`);
  console.log(`[FR-2.7 after transfer] chat.conversation_members roles=${JSON.stringify(dbRole)}`);

  // Does the stale `owner` role on An's row buy An anything?
  const anAdds = await anRaw('post', `/conversations/${conv.id}/members`, {
    userId: '00000000-0000-4000-8000-0000000000ff',
  });
  const anRemoves = await anRaw('delete', `/conversations/${conv.id}/members/${CHI_ID}`);
  const anTransfersBack = await anRaw('post', `/conversations/${conv.id}/owner`, { userId: AN_ID });
  console.log(
    `[FR-2.7 former owner] add=${anAdds.status()} remove=${anRemoves.status()} transferBack=${anTransfersBack.status()}`,
  );

  // And does the stale `member` role on Binh's row cost Binh anything?
  const binhAdds = await binhRaw('post', `/conversations/${conv.id}/members`, {
    userId: '00000000-0000-4000-8000-0000000000ff',
  });
  console.log(`[FR-2.7 new owner] add=${binhAdds.status()}`);

  expect(anAdds.status(), 'the former owner must not still add members').toBeGreaterThanOrEqual(400);
  expect(anRemoves.status(), 'the former owner must not still remove members').toBeGreaterThanOrEqual(400);
  expect(
    anTransfersBack.status(),
    'the former owner must not still transfer ownership',
  ).toBeGreaterThanOrEqual(400);
  expect(binhAdds.status(), 'the new owner must be able to add members').toBeLessThan(300);

  // The role the system reports must be the role the system enforces.
  expect(dtoRole[BINH_ID], 'the new owner must be reported as owner').toBe('owner');
  expect(dtoRole[AN_ID], 'the former owner must be reported as a member').toBe('member');
});

/** FR-2.4: a removed member must also lose the ability to post into the group. */
test('FR-2.4 a removed member can no longer post to the group', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhRaw = rawFor(request, await tokenOf(binh));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa7p-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });
  await anApi.del(`/conversations/${conv.id}/members/${binhUser.id}`);

  const post = await binhRaw('post', `/conversations/${conv.id}/messages`, {
    clientMsgId: crypto.randomUUID(),
    kind: 'text',
    body: `ghost-${id}`,
  });
  console.log(`[FR-2.4 post after removal] ${post.status()} ${(await post.text()).slice(0, 160)}`);
  expect(post.status(), 'a removed member posting to the group').toBeGreaterThanOrEqual(400);
  expect(
    sql(`select count(*) from chat.messages where conversation_id='${conv.id}' and body='ghost-${id}'`),
    'nothing may be stored',
  ).toBe('0');
});

/** FR-2.1: `memberIds` at creation — the creator must still be the only Owner. */
test('FR-2.1 members supplied at creation are Members, the creator alone is Owner', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const binhUser = await findUser(anApi, BINH);

  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa7c-${id}`,
    memberIds: [binhUser.id],
  })) as Conv;

  const dbRoles = rows(
    `select user_id, role from chat.conversation_members where conversation_id='${conv.id}' and deleted_at is null order by user_id`,
  );
  console.log(`[FR-2.1 memberIds at creation] ${JSON.stringify(dbRoles)}`);
  expect(dbRoles.find((r) => r[0] === AN_ID)?.[1], 'creator').toBe('owner');
  expect(dbRoles.find((r) => r[0] === BINH_ID)?.[1], 'supplied member').toBe('member');
  expect(dbRoles.filter((r) => r[1] === 'owner').length, 'exactly one owner').toBe(1);
});
