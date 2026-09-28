import { expect, test } from '@playwright/test';
import { AN, BINH, apiFor, findUser, runId, signedInPage, tokenOf, messageIn } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';
import { BINH_ID, rawFor, sql } from './groups-support';
import { LIVE_PUSH } from './ui-support';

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
  readonly body: string;
}

async function send(api: Api, convId: string, body: string): Promise<Msg> {
  return (await api.post(`/conversations/${convId}/messages`, {
    clientMsgId: crypto.randomUUID(),
    kind: 'text',
    body,
  })) as Msg;
}

/**
 * The floor has to hold on the *paginated* path too, not just the first page.
 * `?before=<seq>` is the cursor FR-3.2/FR-4.2 mandate; a new member pointing it
 * below their own floor is the obvious way to walk behind it.
 */
test('FR-2.3 / FR-4.3 the floor holds when paging backwards with an explicit cursor', async ({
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
    name: `qa5a-page-${id}`,
    memberIds: [],
  })) as Conv;

  const before: Msg[] = [];
  for (let i = 1; i <= 5; i += 1) before.push(await send(anApi, conv.id, `secret${i}-${id}`));

  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  const after1 = await send(anApi, conv.id, `visible1-${id}`);
  const after2 = await send(anApi, conv.id, `visible2-${id}`);

  const floor = Number(
    sql(
      `select joined_at_seq from chat.conversation_members where conversation_id='${conv.id}' and user_id='${BINH_ID}'`,
    ),
  );
  console.log(
    `[paging] floor=${floor} secrets=${before.map((m) => m.seq).join(',')} visible=${after1.seq},${after2.seq}`,
  );

  // Cursor aimed straight at the pre-join block.
  const walk = (await binhApi.get(`/conversations/${conv.id}/messages?limit=50&before=${after1.seq}`)) as {
    items: Msg[];
    nextBeforeSeq: number | null;
  };
  console.log(`[paging] before=${after1.seq} -> ${JSON.stringify(walk)}`);

  const leaked = walk.items.map((m) => m.body).filter((b) => b.startsWith('secret'));
  expect(leaked, 'paging behind the join floor must return nothing').toEqual([]);

  // And one aimed below the floor entirely.
  const deeper = (await binhApi.get(`/conversations/${conv.id}/messages?limit=50&before=${floor}`)) as {
    items: Msg[];
    nextBeforeSeq: number | null;
  };
  console.log(`[paging] before=${floor} -> ${JSON.stringify(deeper)}`);
  expect(
    deeper.items.map((m) => m.body).filter((b) => b.startsWith('secret')),
    'a cursor below the floor must return nothing',
  ).toEqual([]);

  // A new member with two visible messages has no older page. If the server
  // hands back a cursor anyway, the UI offers "Load older messages" over a
  // history the member is not allowed to have.
  const firstPage = (await binhApi.get(`/conversations/${conv.id}/messages?limit=50`)) as {
    items: Msg[];
    nextBeforeSeq: number | null;
  };
  console.log(`[paging] first page nextBeforeSeq=${firstPage.nextBeforeSeq}`);
  expect(firstPage.nextBeforeSeq, 'no older page exists for a member who joined two messages ago').toBeNull();
});

/**
 * `seq` is a single global identity column (`chat.messages.seq`), so the floor
 * is a global number, not a per-conversation one. Two conversations advancing
 * it together is the case where a floor taken from the wrong scope shows up.
 */
test('FR-4.3 the floor survives another conversation advancing seq around the join', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhApi = apiFor(request, await tokenOf(binh));

  const binhUser = await findUser(anApi, BINH);
  const target = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa5b-target-${id}`,
    memberIds: [],
  })) as Conv;
  const noise = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa5b-noise-${id}`,
    memberIds: [],
  })) as Conv;

  const t1 = await send(anApi, target.id, `t-before-${id}`);
  // Another conversation pushes the global sequence past the target's own max.
  await send(anApi, noise.id, `n1-${id}`);
  await send(anApi, noise.id, `n2-${id}`);
  await send(anApi, noise.id, `n3-${id}`);

  await anApi.post(`/conversations/${target.id}/members`, { userId: binhUser.id });

  const t2 = await send(anApi, target.id, `t-after-${id}`);
  const floor = Number(
    sql(
      `select joined_at_seq from chat.conversation_members where conversation_id='${target.id}' and user_id='${BINH_ID}'`,
    ),
  );
  console.log(`[global seq] t1=${t1.seq} floor=${floor} t2=${t2.seq}`);

  const page = (await binhApi.get(`/conversations/${target.id}/messages?limit=50`)) as {
    items: Msg[];
  };
  const bodies = page.items.map((m) => m.body);
  console.log(`[global seq] binh sees ${JSON.stringify(bodies)}`);
  expect(bodies, 'the pre-join message must still be hidden').not.toContain(`t-before-${id}`);
  expect(bodies, 'the post-join message must still be visible').toContain(`t-after-${id}`);
  expect(bodies, 'nothing from the other conversation may appear').not.toContain(`n1-${id}`);
});

/**
 * A message sent to the group *between* the add call returning and the new
 * member's client connecting — the live path rather than the history read.
 */
test('FR-2.3 a message sent right after the join reaches the new member live', async ({
  browser,
  request,
}) => {
  // Live delivery, not history: the assertion below is about a frame arriving
  // over the chat WebSocket. Vite proxies `/api` only and the dev server is
  // HTTP-only, so the browser's `/ws` resolves to Vite's HMR endpoint and no
  // chat frame is ever delivered locally (ADR-004; `docs/architecture.md`
  // marks WebSocket end-to-end ❌ locally). Set E2E_LIVE_PUSH=1 against a
  // stack that has it — the assertion is unchanged.
  test.skip(
    !LIVE_PUSH,
    'live WebSocket push does not run locally (ADR-004); set E2E_LIVE_PUSH=1 against a deployed stack',
  );
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa5c-live-${id}`,
    memberIds: [],
  })) as Conv;

  await send(anApi, conv.id, `pre-${id}`);
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  await binh.goto(`/c/${conv.id}`);
  // Wait for the socket to be up before sending, so this is the live path.
  await binh.waitForTimeout(1500);
  await send(anApi, conv.id, `live-${id}`);

  await expect(messageIn(binh, `live-${id}`), 'live delivery to a new member').toBeVisible({
    timeout: 10_000,
  });
  await expect(messageIn(binh, `pre-${id}`), 'the pre-join message must never appear').toHaveCount(0);
});

/**
 * FR-2.3 again from the other end: adding someone who is already a member must
 * not reset their floor and wipe the history they are entitled to.
 */
test('FR-2.3 re-adding an existing member does not erase their history', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhApi = apiFor(request, await tokenOf(binh));
  const anRaw = rawFor(request, await tokenOf(an));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa5d-readd-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  await send(anApi, conv.id, `entitled-${id}`);

  const readd = await anRaw('post', `/conversations/${conv.id}/members`, { userId: binhUser.id });
  console.log(
    `[re-add] status=${readd.status()} body=${(await readd.text()).slice(0, 200)} floor=${sql(
      `select joined_at_seq from chat.conversation_members where conversation_id='${conv.id}' and user_id='${BINH_ID}'`,
    )}`,
  );

  const bodies = (
    (await binhApi.get(`/conversations/${conv.id}/messages?limit=50`)) as {
      items: Msg[];
    }
  ).items.map((m) => m.body);
  console.log(`[re-add] binh sees ${JSON.stringify(bodies)}`);
  expect(bodies, 'a message Binh was entitled to must survive a duplicate add').toContain(`entitled-${id}`);
});
