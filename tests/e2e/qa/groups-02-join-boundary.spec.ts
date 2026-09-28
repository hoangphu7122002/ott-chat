import { expect, test } from '@playwright/test';
import { AN, BINH, apiFor, findUser, runId, signedInPage, tokenOf, messageIn } from '@e2e/support/fixtures';
import { BINH_ID, type MemberRow, rows, sql } from './groups-support';
import type { Api } from '@e2e/support/fixtures';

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
  readonly id: string;
  readonly seq: number;
  readonly body: string;
}

async function send(api: Api, convId: string, body: string): Promise<Msg> {
  return (await api.post(`/conversations/${convId}/messages`, {
    clientMsgId: crypto.randomUUID(),
    kind: 'text',
    body,
  })) as Msg;
}

async function bodiesSeenBy(api: Api, convId: string): Promise<string[]> {
  const page = (await api.get(`/conversations/${convId}/messages?limit=50`)) as { items: Msg[] };
  return page.items.map((m) => m.body);
}

/**
 * FR-2.3 "a new member sees messages **from the moment they joined**"
 * FR-4.3 "Enforced by a `joined_at_seq` floor on the membership row"
 *
 * Built as its own world: five messages either side of one join, each body
 * carrying the run id, so nothing here can be satisfied by a leftover row.
 */
test('FR-2.3 / FR-4.3 the join boundary is exact', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhApi = apiFor(request, await tokenOf(binh));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa3-join-${id}`,
    memberIds: [],
  })) as Conv;

  // Three before the join. `before3` is the message immediately before it.
  const before1 = await send(anApi, conv.id, `before1-${id}`);
  const before2 = await send(anApi, conv.id, `before2-${id}`);
  const before3 = await send(anApi, conv.id, `before3-${id}`);

  // --- the join ------------------------------------------------------------
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  // Two after. `after1` is the message immediately after it.
  const after1 = await send(anApi, conv.id, `after1-${id}`);
  const after2 = await send(anApi, conv.id, `after2-${id}`);

  const floor = Number(
    sql(
      `select joined_at_seq from chat.conversation_members where conversation_id='${conv.id}' and user_id='${BINH_ID}'`,
    ),
  );
  console.log(
    `[FR-4.3] seqs before=[${before1.seq},${before2.seq},${before3.seq}] joined_at_seq=${floor} after=[${after1.seq},${after2.seq}]`,
  );

  const members = (await anApi.get(`/conversations/${conv.id}/members`)) as { items: MemberRow[] };
  const apiFloor = members.items.find((m) => m.userId === BINH_ID)?.joinedAtSeq;
  expect(apiFloor, 'API and DB must agree on the floor').toBe(floor);

  // --- what Binh can actually read ----------------------------------------
  const seen = await bodiesSeenBy(binhApi, conv.id);
  console.log(`[FR-2.3] binh sees: ${JSON.stringify(seen)}`);

  const mine = seen.filter((b) => b.endsWith(id));
  expect(mine.sort(), 'exactly the two messages sent after the join').toEqual(
    [`after1-${id}`, `after2-${id}`].sort(),
  );

  // Spelled out per boundary message so a failure names which side slipped.
  expect(seen, 'the message immediately BEFORE the join must be hidden').not.toContain(`before3-${id}`);
  expect(seen, 'the message immediately AFTER the join must be visible').toContain(`after1-${id}`);
  expect(seen, 'older messages must be hidden').not.toContain(`before1-${id}`);
  expect(seen, 'older messages must be hidden').not.toContain(`before2-${id}`);
});

test('FR-2.3 the boundary the UI shows matches the boundary the API allows', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa3-ui-${id}`,
    memberIds: [],
  })) as Conv;

  await send(anApi, conv.id, `before-last-${id}`);
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });
  await send(anApi, conv.id, `after-first-${id}`);

  await binh.goto(`/c/${conv.id}`);
  await expect(messageIn(binh, `after-first-${id}`)).toBeVisible({ timeout: 10_000 });
  await expect(messageIn(binh, `before-last-${id}`), 'pre-join message must not render').toHaveCount(0);
});

/**
 * The other direction of "off by one": a member added when the group is empty.
 * The floor defaults to 0, so a `>=` filter and a `>` filter differ on nothing
 * here — but the FIRST message after such a join must still be visible.
 */
test('FR-2.3 a member added before any message still sees the first message', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhApi = apiFor(request, await tokenOf(binh));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa3-empty-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  const first = await send(anApi, conv.id, `first-${id}`);
  const floor = Number(
    sql(
      `select joined_at_seq from chat.conversation_members where conversation_id='${conv.id}' and user_id='${BINH_ID}'`,
    ),
  );
  console.log(`[FR-4.3 empty-group] floor=${floor} first.seq=${first.seq}`);

  const seen = await bodiesSeenBy(binhApi, conv.id);
  expect(seen, 'the first message of the group must reach a member who joined before it').toContain(
    `first-${id}`,
  );
});

/**
 * FR-4.3 is about the floor on the *membership row*. A member who leaves and
 * is re-added must get a new floor, or history they were removed from leaks
 * back. Reported separately from the main boundary case.
 */
test('FR-4.3 re-joining moves the floor forward', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhApi = apiFor(request, await tokenOf(binh));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa3-rejoin-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  await send(anApi, conv.id, `while-in-${id}`);
  await anApi.del(`/conversations/${conv.id}/members/${binhUser.id}`);
  const gap = await send(anApi, conv.id, `while-out-${id}`);
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });
  await send(anApi, conv.id, `after-rejoin-${id}`);

  const floor = Number(
    sql(
      `select joined_at_seq from chat.conversation_members where conversation_id='${conv.id}' and user_id='${BINH_ID}'`,
    ),
  );
  const allRows = rows(
    `select role, joined_at_seq, deleted_at from chat.conversation_members where conversation_id='${conv.id}' and user_id='${BINH_ID}'`,
  );
  console.log(`[FR-4.3 rejoin] floor=${floor} gap.seq=${gap.seq} rows=${JSON.stringify(allRows)}`);

  const seen = await bodiesSeenBy(binhApi, conv.id);
  console.log(`[FR-4.3 rejoin] binh sees ${JSON.stringify(seen.filter((b) => b.endsWith(id)))}`);

  expect(seen, 'after re-joining Binh must see the new message').toContain(`after-rejoin-${id}`);
  expect(seen, 'a message sent while Binh was removed must stay hidden').not.toContain(`while-out-${id}`);
});
