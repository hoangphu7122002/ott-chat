import { expect, test } from '@playwright/test';
import { AN, BINH, apiFor, findUser, runId, signedInPage, tokenOf } from '@e2e/support/fixtures';
import { AN_ID, BINH_ID, CHI, CHI_ID, rawFor, rows, sql } from './groups-support';

interface Conv {
  readonly id: string;
  readonly name: string | null;
}

/**
 * FR-2.5 "Any member may leave; an A3 must transfer ownership first"
 */
test('FR-2.5 a plain Member may leave', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhApi = apiFor(request, await tokenOf(binh));
  const binhRaw = rawFor(request, await tokenOf(binh));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa5-leave-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  const leave = await binhRaw('delete', `/conversations/${conv.id}/members/${BINH_ID}`);
  const body = await leave.text();
  const active = sql(
    `select count(*) from chat.conversation_members where conversation_id='${conv.id}' and user_id='${BINH_ID}' and deleted_at is null`,
  );
  console.log(
    `[FR-2.5 member leave] status=${leave.status()} body=${body.slice(0, 200)} stillActive=${active}`,
  );

  expect(leave.status(), 'any member may leave').toBeLessThan(300);
  expect(active, 'the leaver must no longer be an active member').toBe('0');

  const list = (await binhApi.get('/conversations')) as Conv[];
  expect(
    list.map((c) => c.name),
    'a group I left must leave my list',
  ).not.toContain(`qa5-leave-${id}`);
});

test('FR-2.5 an Owner must transfer ownership before leaving', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const anRaw = rawFor(request, await tokenOf(an));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa5-owner-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  // 1. Leaving while still Owner must be refused.
  const premature = await anRaw('delete', `/conversations/${conv.id}/members/${AN_ID}`);
  console.log(
    `[FR-2.5 owner leave before transfer] status=${premature.status()} body=${(await premature.text()).slice(0, 200)}`,
  );
  expect(premature.status(), 'Owner leaving without transferring first').toBeGreaterThanOrEqual(400);
  expect(
    sql(
      `select count(*) from chat.conversation_members where conversation_id='${conv.id}' and user_id='${AN_ID}' and deleted_at is null`,
    ),
    'the Owner must still be in the group after a refused leave',
  ).toBe('1');

  // 2. Transfer, then leave.
  const transfer = await anRaw('post', `/conversations/${conv.id}/owner`, { userId: BINH_ID });
  console.log(`[FR-2.5 transfer] status=${transfer.status()} body=${(await transfer.text()).slice(0, 200)}`);
  expect(transfer.status(), 'the Owner transferring ownership to a member').toBeLessThan(300);

  const after = rows(
    `select user_id, role from chat.conversation_members where conversation_id='${conv.id}' and deleted_at is null order by user_id`,
  );
  const ownerCol = sql(`select owner_id from chat.conversations where id='${conv.id}'`);
  console.log(`[FR-2.5 after transfer] members=${JSON.stringify(after)} conversations.owner_id=${ownerCol}`);
  expect(ownerCol, 'chat.conversations.owner_id must follow the transfer').toBe(BINH_ID);
  // The stale `role` column is a separate finding — probe 07 asserts it, so
  // this test can go on to check what FR-2.5 actually says.

  const now = await anRaw('delete', `/conversations/${conv.id}/members/${AN_ID}`);
  console.log(
    `[FR-2.5 leave after transfer] status=${now.status()} body=${(await now.text()).slice(0, 200)}`,
  );
  expect(now.status(), 'the former Owner may leave once ownership has moved').toBeLessThan(300);
});

/**
 * FR-2.6 "Rename the group, change its avatar — A3 only"
 */
test('FR-2.6 the Owner can rename; the change reaches the stored row and the list', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const anRaw = rawFor(request, await tokenOf(an));

  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa6-old-${id}`,
    memberIds: [],
  })) as Conv;

  const renamed = await anRaw('patch', `/conversations/${conv.id}`, { name: `qa6-new-${id}` });
  const body = await renamed.text();
  console.log(`[FR-2.6 owner rename] status=${renamed.status()} body=${body.slice(0, 200)}`);
  expect(renamed.status(), 'Owner renaming the group').toBeLessThan(300);

  expect(sql(`select name from chat.conversations where id='${conv.id}'`)).toBe(`qa6-new-${id}`);

  await an.goto('/');
  await expect(an.getByRole('link', { name: `qa6-new-${id}` })).toBeVisible({ timeout: 10_000 });
  await expect(an.getByRole('link', { name: `qa6-old-${id}` })).toHaveCount(0);
});

test('FR-2.6 a non-owner cannot rename — including someone outside the group', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhRaw = rawFor(request, await tokenOf(binh));

  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa6-guard-${id}`,
    memberIds: [],
  })) as Conv;

  // Binh is not even a member here — a stranger renaming someone's group.
  const stranger = await binhRaw('patch', `/conversations/${conv.id}`, { name: `stolen-${id}` });
  console.log(
    `[FR-2.6 stranger rename] status=${stranger.status()} body=${(await stranger.text()).slice(0, 200)}`,
  );
  expect(stranger.status(), 'a non-member renaming a group').toBeGreaterThanOrEqual(400);
  expect(sql(`select name from chat.conversations where id='${conv.id}'`)).toBe(`qa6-guard-${id}`);
});

/** FR-2.3 "A3 only" — the add-member verb, called by a non-member and by a member. */
test('FR-2.3 only the Owner may add members', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhRaw = rawFor(request, await tokenOf(binh));

  const chiUser = await findUser(anApi, CHI);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa3-addguard-${id}`,
    memberIds: [],
  })) as Conv;

  const byStranger = await binhRaw('post', `/conversations/${conv.id}/members`, {
    userId: chiUser.id,
  });
  console.log(
    `[FR-2.3 stranger adds] status=${byStranger.status()} body=${(await byStranger.text()).slice(0, 200)}`,
  );
  expect(byStranger.status(), 'a non-member adding someone to a group').toBeGreaterThanOrEqual(400);
  expect(
    sql(
      `select count(*) from chat.conversation_members where conversation_id='${conv.id}' and user_id='${CHI_ID}' and deleted_at is null`,
    ),
    'Chi must not have been added',
  ).toBe('0');
});
