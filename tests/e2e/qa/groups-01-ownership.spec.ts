import { expect, test } from '@playwright/test';
import { AN, BINH, apiFor, findUser, runId, signedInPage, tokenOf } from '@e2e/support/fixtures';
import { AN_ID, BINH_ID, CHI, CHI_ID, type MemberRow, rawFor, rows, sql } from './groups-support';

interface Conv {
  readonly id: string;
  readonly kind: string;
  readonly name: string | null;
  readonly ownerId: string | null;
}

test.describe('FR-2.1 / FR-2.2 / FR-2.7', () => {
  test('FR-2.1 the creator of a group becomes its Owner', async ({ browser, request }) => {
    const id = runId();
    const an = await signedInPage(browser, AN);
    const api = apiFor(request, await tokenOf(an));

    const conv = (await api.post('/conversations', {
      kind: 'group',
      name: `qa1-own-${id}`,
      memberIds: [],
    })) as Conv;

    // What the API says.
    const members = (await api.get(`/conversations/${conv.id}/members`)) as { items: MemberRow[] };
    const me = members.items.find((m) => m.userId === AN_ID);
    expect(me, 'creator must be a member').toBeDefined();
    expect(me?.role, 'creator role via API').toBe('owner');

    // What the database says.
    const dbRole = sql(
      `select role from chat.conversation_members where conversation_id='${conv.id}' and user_id='${AN_ID}'`,
    );
    const dbOwner = sql(`select owner_id from chat.conversations where id='${conv.id}'`);
    console.log(`[FR-2.1] api=${me?.role} db.role=${dbRole} db.owner_id=${dbOwner}`);
    expect(dbRole, 'creator role in chat.conversation_members').toBe('owner');
    expect(dbOwner, 'chat.conversations.owner_id').toBe(AN_ID);
  });

  test('FR-2.2 my group list holds every group I am in and no others', async ({ browser, request }) => {
    const id = runId();
    const an = await signedInPage(browser, AN);
    const binh = await signedInPage(browser, BINH);
    const anApi = apiFor(request, await tokenOf(an));
    const binhApi = apiFor(request, await tokenOf(binh));

    const binhUser = await findUser(anApi, BINH);

    // G-IN: Binh is a member. G-OUT: Binh is not.
    const gIn = (await anApi.post('/conversations', {
      kind: 'group',
      name: `qa2-in-${id}`,
      memberIds: [],
    })) as Conv;
    await anApi.post(`/conversations/${gIn.id}/members`, { userId: binhUser.id });

    (await anApi.post('/conversations', {
      kind: 'group',
      name: `qa2-out-${id}`,
      memberIds: [],
    })) as Conv;

    // --- API view -----------------------------------------------------------
    const list = (await binhApi.get('/conversations')) as Conv[];
    const names = list.map((c) => c.name);
    console.log(
      `[FR-2.2] binh api list contains qa2-in=${names.includes(`qa2-in-${id}`)} qa2-out=${names.includes(`qa2-out-${id}`)}`,
    );
    expect(names, 'a group Binh belongs to must be listed').toContain(`qa2-in-${id}`);
    expect(names, 'a group Binh does NOT belong to must not be listed').not.toContain(`qa2-out-${id}`);

    // --- database view ------------------------------------------------------
    const dbGroups = rows(
      `select c.name from chat.conversations c join chat.conversation_members m on m.conversation_id=c.id
       where m.user_id='${BINH_ID}' and m.deleted_at is null and c.name like 'qa2-%${id}'`,
    ).map((r) => r[0]);
    expect(dbGroups.sort()).toEqual([`qa2-in-${id}`]);

    // --- UI view ------------------------------------------------------------
    await binh.goto('/');
    await expect(binh.getByRole('link', { name: `qa2-in-${id}` })).toBeVisible({ timeout: 10_000 });
    await expect(binh.getByRole('link', { name: `qa2-out-${id}` })).toHaveCount(0);
  });

  test('FR-2.7 a Member cannot call the group admin APIs', async ({ browser, request }) => {
    const id = runId();
    const an = await signedInPage(browser, AN);
    const binh = await signedInPage(browser, BINH);
    const anApi = apiFor(request, await tokenOf(an));
    const binhRaw = rawFor(request, await tokenOf(binh));

    const binhUser = await findUser(anApi, BINH);
    const chiUser = await findUser(anApi, CHI);

    const conv = (await anApi.post('/conversations', {
      kind: 'group',
      name: `qa7-${id}`,
      memberIds: [],
    })) as Conv;
    await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });
    await anApi.post(`/conversations/${conv.id}/members`, { userId: chiUser.id });

    // Every admin verb, called by a plain Member. Each must be refused.
    const addMember = (
      await binhRaw('post', `/conversations/${conv.id}/members`, {
        userId: '00000000-0000-4000-8000-0000000000ff',
      })
    ).status();
    const removeOther = (await binhRaw('delete', `/conversations/${conv.id}/members/${CHI_ID}`)).status();
    const rename = (await binhRaw('patch', `/conversations/${conv.id}`, { name: `hijacked-${id}` })).status();
    const transferOwner = (
      await binhRaw('post', `/conversations/${conv.id}/owner`, { userId: BINH_ID })
    ).status();

    console.log(
      `[FR-2.7] addMember=${addMember} removeOther=${removeOther} rename=${rename} transferOwner=${transferOwner}`,
    );

    const after = rows(
      `select user_id, role from chat.conversation_members where conversation_id='${conv.id}' and deleted_at is null order by role`,
    );
    const name = sql(`select name from chat.conversations where id='${conv.id}'`);
    console.log(`[FR-2.7] db members after=${JSON.stringify(after)} name=${name}`);

    // "cannot call" = refused. 403 is the natural code; any 4xx is still a refusal.
    expect(addMember, 'Member adding a member').toBeGreaterThanOrEqual(400);
    expect(removeOther, 'Member removing another member').toBeGreaterThanOrEqual(400);
    expect(rename, 'Member renaming the group').toBeGreaterThanOrEqual(400);
    expect(transferOwner, 'Member seizing ownership').toBeGreaterThanOrEqual(400);

    // And nothing may have actually changed.
    expect(name, 'group name must be untouched').toBe(`qa7-${id}`);
    expect(
      after.find((r) => r[0] === CHI_ID),
      'Chi must still be a member',
    ).toBeDefined();
    expect(after.find((r) => r[0] === BINH_ID)?.[1], 'Binh must still be a plain member').toBe('member');
  });
});
