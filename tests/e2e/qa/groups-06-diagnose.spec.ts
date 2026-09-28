import { expect, test } from '@playwright/test';
import { AN, BINH, apiFor, findUser, runId, signedInPage, tokenOf, messageIn } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';
import { AN_ID, BINH_ID, type MemberRow, rawFor, rows, sql } from './groups-support';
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
 * Failure 1, pinned down: after `POST /conversations/:id/owner`, which of the
 * two records does authorisation actually believe? They disagree.
 */
test('DIAG FR-2.5/FR-2.7 who is the owner after a transfer', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const anRaw = rawFor(request, await tokenOf(an));
  const binhRaw = rawFor(request, await tokenOf(binh));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa6d-own-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  await anRaw('post', `/conversations/${conv.id}/owner`, { userId: BINH_ID });

  console.log(
    `[DIAG owner] conversations.owner_id=${sql(`select owner_id from chat.conversations where id='${conv.id}'`)}`,
  );
  console.log(
    `[DIAG owner] conversation_members roles=${JSON.stringify(
      rows(
        `select user_id, role from chat.conversation_members where conversation_id='${conv.id}' and deleted_at is null order by user_id`,
      ),
    )}`,
  );
  const membersDto = (await anApi.get(`/conversations/${conv.id}/members`)) as { items: MemberRow[] };
  console.log(`[DIAG owner] GET members DTO=${JSON.stringify(membersDto.items)}`);

  // Can the NEW owner exercise owner powers?
  const newOwnerRename = await binhRaw('patch', `/conversations/${conv.id}`, {
    name: `qa6d-by-new-owner-${id}`,
  });
  console.log(
    `[DIAG owner] new owner (Binh) rename -> ${newOwnerRename.status()} ${(await newOwnerRename.text()).slice(0, 160)}`,
  );

  // Can the OLD owner still exercise them?
  const oldOwnerRename = await anRaw('patch', `/conversations/${conv.id}`, {
    name: `qa6d-by-old-owner-${id}`,
  });
  console.log(
    `[DIAG owner] former owner (An) rename -> ${oldOwnerRename.status()} ${(await oldOwnerRename.text()).slice(0, 160)}`,
  );
  console.log(`[DIAG owner] final name=${sql(`select name from chat.conversations where id='${conv.id}'`)}`);

  // Can the former owner now leave?
  const leave = await anRaw('delete', `/conversations/${conv.id}/members/${AN_ID}`);
  console.log(`[DIAG owner] former owner leave -> ${leave.status()} ${(await leave.text()).slice(0, 160)}`);

  // The assertion the criterion actually makes.
  expect(newOwnerRename.status(), 'the NEW owner must hold owner rights').toBeLessThan(300);
  expect(oldOwnerRename.status(), 'the FORMER owner must NOT hold owner rights').toBeGreaterThanOrEqual(400);
});

/**
 * Failure 2, pinned down: is live fan-out broken for a member who joined after
 * the group already had messages? Control group in the same test.
 */
test('DIAG FR-2.3 live fan-out, with and without pre-join history', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhUser = await findUser(anApi, BINH);

  // CONTROL: empty group, Binh added, then a message.
  const ctrl = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa6d-ctrl-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${ctrl.id}/members`, { userId: binhUser.id });

  // SUBJECT: group with one message, then Binh added.
  const subj = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa6d-subj-${id}`,
    memberIds: [],
  })) as Conv;
  const pre = await send(anApi, subj.id, `pre-${id}`);
  await anApi.post(`/conversations/${subj.id}/members`, { userId: binhUser.id });

  const ctrlFloor = sql(
    `select joined_at_seq from chat.conversation_members where conversation_id='${ctrl.id}' and user_id='${BINH_ID}'`,
  );
  const subjFloor = sql(
    `select joined_at_seq from chat.conversation_members where conversation_id='${subj.id}' and user_id='${BINH_ID}'`,
  );
  console.log(`[DIAG live] ctrlFloor=${ctrlFloor} subjFloor=${subjFloor} pre.seq=${pre.seq}`);

  const frames: string[] = [];
  binh.on('websocket', (ws) => {
    ws.on('framereceived', (f) => frames.push(String(f.payload).slice(0, 300)));
  });

  await binh.goto(`/c/${ctrl.id}`);
  await binh.waitForTimeout(2000);
  const ctrlMsg = await send(anApi, ctrl.id, `ctrl-live-${id}`);
  await binh.waitForTimeout(4000);
  const ctrlSeen = await messageIn(binh, `ctrl-live-${id}`).count();

  await binh.goto(`/c/${subj.id}`);
  await binh.waitForTimeout(2000);
  const subjMsg = await send(anApi, subj.id, `subj-live-${id}`);
  await binh.waitForTimeout(4000);
  const subjSeen = await messageIn(binh, `subj-live-${id}`).count();

  console.log(`[DIAG live] ctrl seq=${ctrlMsg.seq} rendered=${ctrlSeen}`);
  console.log(`[DIAG live] subj seq=${subjMsg.seq} rendered=${subjSeen}`);
  console.log(`[DIAG live] ws frames=\n${frames.join('\n')}`);

  // Does a plain reload show it? Separates "not delivered" from "not stored/visible".
  await binh.reload();
  await expect(messageIn(binh, `subj-live-${id}`)).toBeVisible({ timeout: 10_000 });
  console.log('[DIAG live] subj message IS visible after reload — so the gap is delivery, not history');

  // These two are the only live-delivery assertions in the file; everything
  // above them — the floors, the reload — is checked locally and is what makes
  // this a diagnosis rather than a pass/fail. The WebSocket does not run here
  // (ADR-004), so they are stated where it does and recorded where it does not.
  if (LIVE_PUSH) {
    expect(ctrlSeen, 'control: live delivery into a group with no pre-join history').toBe(1);
    expect(subjSeen, 'subject: live delivery into a group that had pre-join history').toBe(1);
  } else {
    test.info().annotations.push({
      type: 'not-asserted',
      description: `live delivery not checked: no WebSocket push locally (ADR-004). Observed ctrlSeen=${ctrlSeen} subjSeen=${subjSeen}; set E2E_LIVE_PUSH=1 to assert.`,
    });
  }
});

/** Failure 3, pinned down: what a duplicate add does to the stored floor. */
test('DIAG FR-2.3 duplicate add resets the floor', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhApi = apiFor(request, await tokenOf(binh));
  const anRaw = rawFor(request, await tokenOf(an));

  const binhUser = await findUser(anApi, BINH);
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa6d-readd-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });

  const m = await send(anApi, conv.id, `entitled-${id}`);
  const before = sql(
    `select joined_at_seq from chat.conversation_members where conversation_id='${conv.id}' and user_id='${BINH_ID}'`,
  );
  const seenBefore = (
    (await binhApi.get(`/conversations/${conv.id}/messages?limit=50`)) as {
      items: Msg[];
    }
  ).items.map((x) => x.body);

  const readd = await anRaw('post', `/conversations/${conv.id}/members`, { userId: binhUser.id });
  const after = sql(
    `select joined_at_seq from chat.conversation_members where conversation_id='${conv.id}' and user_id='${BINH_ID}'`,
  );
  const seenAfter = (
    (await binhApi.get(`/conversations/${conv.id}/messages?limit=50`)) as {
      items: Msg[];
    }
  ).items.map((x) => x.body);

  console.log(
    `[DIAG re-add] msg.seq=${m.seq} floorBefore=${before} floorAfter=${after} status=${readd.status()}`,
  );
  console.log(
    `[DIAG re-add] seenBefore=${JSON.stringify(seenBefore)} seenAfter=${JSON.stringify(seenAfter)}`,
  );
  console.log(
    `[DIAG re-add] member rows=${JSON.stringify(
      rows(
        `select user_id, role, joined_at_seq, deleted_at from chat.conversation_members where conversation_id='${conv.id}' order by user_id`,
      ),
    )}`,
  );

  expect(after, 'a duplicate add must not move the floor').toBe(before);
  expect(seenAfter, 'history must survive a duplicate add').toEqual(seenBefore);
});
