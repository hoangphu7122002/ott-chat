import { expect, test } from '@playwright/test';
import {
  AN,
  BINH,
  apiFor,
  findUser,
  runId,
  signedInPage,
  tokenOf,
  messageIn,
  thread,
} from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';
import type { APIRequestContext } from '@playwright/test';
import { CHI, rawFor, sql } from './groups-support';
import { solidPng } from './avatar-support';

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
  readonly kind?: string;
}

async function send(api: Api, convId: string, body: string): Promise<Msg> {
  return (await api.post(`/conversations/${convId}/messages`, {
    clientMsgId: crypto.randomUUID(),
    kind: 'text',
    body,
  })) as Msg;
}

/** FR-1.9 / FR-2 — someone outside the group gets nothing from any group endpoint. */
test('FR-1.9 a non-member cannot read, post to, or list members of a group', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const chi = await signedInPage(browser, CHI);
  const anApi = apiFor(request, await tokenOf(an));
  const chiRaw = rawFor(request, await tokenOf(chi));

  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa8-private-${id}`,
    memberIds: [],
  })) as Conv;
  await send(anApi, conv.id, `secret-${id}`);

  const read = await chiRaw('get', `/conversations/${conv.id}/messages?limit=50`);
  const readBody = await read.text();
  const post = await chiRaw('post', `/conversations/${conv.id}/messages`, {
    clientMsgId: crypto.randomUUID(),
    kind: 'text',
    body: `intruder-${id}`,
  });
  const members = await chiRaw('get', `/conversations/${conv.id}/members`);
  const markRead = await chiRaw('put', `/conversations/${conv.id}/read`, { seq: 999999 });
  console.log(
    `[FR-1.9 stranger] read=${read.status()} post=${post.status()} members=${members.status()} read-mark=${markRead.status()}`,
  );

  expect(read.status(), 'non-member reading history').toBeGreaterThanOrEqual(400);
  expect(readBody).not.toContain(`secret-${id}`);
  expect(post.status(), 'non-member posting').toBeGreaterThanOrEqual(400);
  expect(members.status(), 'non-member listing members').toBeGreaterThanOrEqual(400);
  expect(markRead.status(), 'non-member moving a read mark').toBeGreaterThanOrEqual(400);
  expect(
    sql(`select count(*) from chat.messages where conversation_id='${conv.id}' and body='intruder-${id}'`),
  ).toBe('0');

  // UI: navigating straight to the group must not render its messages.
  await chi.goto(`/c/${conv.id}`);
  await chi.waitForTimeout(2000);
  await expect(messageIn(chi, `secret-${id}`), 'stranger UI must not render group content').toHaveCount(0);
  await chi.goto('/');
  await expect(chi.getByRole('link', { name: `qa8-private-${id}` })).toHaveCount(0);
});

/** FR-1.9 — group endpoints without a token. */
test('FR-1.9 group endpoints reject a missing or invalid JWT', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa8-jwt-${id}`,
    memberIds: [],
  })) as Conv;

  const bad = rawFor(request, 'not-a-jwt');
  const statuses = [
    (await request.get('/api/v1/conversations')).status(),
    (await request.get(`/api/v1/conversations/${conv.id}/members`)).status(),
    (
      await bad('post', `/conversations/${conv.id}/members`, {
        userId: '00000000-0000-4000-8000-00000000000c',
      })
    ).status(),
    (await bad('patch', `/conversations/${conv.id}`, { name: 'x' })).status(),
    (await bad('post', '/conversations', { kind: 'group', name: `qa8-anon-${id}`, memberIds: [] })).status(),
  ];
  console.log(`[FR-1.9 no jwt] ${statuses.join(',')}`);
  for (const s of statuses) expect(s).toBe(401);
});

/** FR-4.2 "Group history, paginated — as FR-3.2": 50 per page, older loaded by seq, through the UI. */
test('FR-4.2 group history pages 50 at a time and loads older through the UI', async ({
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhApi = apiFor(request, await tokenOf(binh));
  const binhUser = await findUser(anApi, BINH);

  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa8-page-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: binhUser.id });
  for (let i = 1; i <= 60; i += 1) await send(anApi, conv.id, `m${String(i).padStart(2, '0')}-${id}`);

  // API: first page is the newest 50, cursor leads to the remaining 10, in seq order.
  const p1 = (await binhApi.get(`/conversations/${conv.id}/messages?limit=50`)) as {
    items: Msg[];
    nextBeforeSeq: number | null;
  };
  expect(p1.items.length).toBe(50);
  expect(p1.nextBeforeSeq).not.toBeNull();
  const p2 = (await binhApi.get(
    `/conversations/${conv.id}/messages?limit=50&before=${p1.nextBeforeSeq}`,
  )) as {
    items: Msg[];
    nextBeforeSeq: number | null;
  };
  // D-121 (release #11): adding Binh writes a `kind: 'system'` member_added
  // line, which takes a seq and sits in Binh's history below m01 (his floor is
  // taken before it). The pages still carry the 60 user messages in seq order;
  // the system line is extra, not in place of one of them.
  const merged = [...p2.items, ...p1.items].sort((a, b) => a.seq - b.seq);
  const systemLines = merged.filter((m) => m.kind === 'system');
  expect(systemLines.length, "D-121: the member_added line is in Binh's history").toBe(1);
  const all = merged.filter((m) => m.kind !== 'system').map((m) => m.body);
  expect(all).toEqual(Array.from({ length: 60 }, (_, k) => `m${String(k + 1).padStart(2, '0')}-${id}`));

  // UI: Binh opens the group, sees m60 but not m01 until "Load older messages".
  await binh.goto(`/c/${conv.id}`);
  await expect(messageIn(binh, `m60-${id}`)).toBeVisible({ timeout: 10_000 });
  await expect(messageIn(binh, `m11-${id}`)).toBeVisible();
  await expect(messageIn(binh, `m10-${id}`), 'older than one page must not be loaded yet').toHaveCount(0);
  await binh.getByRole('button', { name: 'Load older messages' }).click();
  await expect(messageIn(binh, `m01-${id}`)).toBeVisible({ timeout: 10_000 });
  await expect(binh.getByRole('button', { name: 'Load older messages' })).toHaveCount(0);

  // Displayed order is seq order.
  const texts = await thread(binh)
    .getByText(new RegExp(`^m\\d\\d-${id}$`))
    .allTextContents();
  expect(texts).toEqual(all);
});

/** FR-4.1 (store side only) — a message sent in the group UI reaches every member's history. */
test('FR-4.1 a message sent from the UI is readable by every member', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const chi = await signedInPage(browser, CHI);
  const anApi = apiFor(request, await tokenOf(an));
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa8-fan-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: (await findUser(anApi, BINH)).id });
  await anApi.post(`/conversations/${conv.id}/members`, { userId: (await findUser(anApi, CHI)).id });

  await an.goto(`/c/${conv.id}`);
  await an.getByPlaceholder('Message').fill(`hello-all-${id}`);
  await an.getByRole('button', { name: 'Send' }).click();
  await expect(messageIn(an, `hello-all-${id}`)).toBeVisible();

  for (const p of [binh, chi]) {
    await p.goto(`/c/${conv.id}`);
    await expect(messageIn(p, `hello-all-${id}`)).toBeVisible({ timeout: 10_000 });
  }
});

/**
 * A group avatar the D-122 way (release #11, QA-2): ask for a presigned POST,
 * upload the picture to it, return the key for `PATCH { avatarKey }`. A
 * free-text `avatarUrl` string is no longer accepted by design; only `null`,
 * to clear, is. `upload` is the presign status, so a Member's refusal shows.
 */
async function groupAvatarKey(
  request: APIRequestContext,
  token: string,
  convId: string,
): Promise<{ upload: number; key: string | null }> {
  const png = solidPng(64, 64, [30, 120, 200]);
  const raw = rawFor(request, token);
  const res = await raw('post', `/conversations/${convId}/avatar/upload-url`, {
    contentType: 'image/png',
    sizeBytes: png.length,
  });
  if (!res.ok()) return { upload: res.status(), key: null };
  const { url, fields, key } = (await res.json()) as {
    url: string;
    fields: Record<string, string>;
    key: string;
  };
  const put = await request.post(url, {
    multipart: { ...fields, file: { name: 'avatar.png', mimeType: 'image/png', buffer: png } },
  });
  expect(put.ok(), `upload to the presigned POST: ${put.status()} ${await put.text()}`).toBeTruthy();
  return { upload: res.status(), key };
}

/** FR-2.6 "change its avatar — A3 only". */
test('FR-2.6 the Owner can change the group avatar', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const anRaw = rawFor(request, await tokenOf(an));
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa8-av-${id}`,
    memberIds: [],
  })) as Conv;

  // D-122: set by an uploaded key, not a pasted URL (see groupAvatarKey).
  const { key } = await groupAvatarKey(request, await tokenOf(an), conv.id);
  const res = await anRaw('patch', `/conversations/${conv.id}`, { name: `qa8-av-${id}`, avatarKey: key });
  const list = (await anApi.get('/conversations')) as Record<string, unknown>[];
  const mine = list.find((c) => c.id === conv.id) ?? {};
  console.log(`[FR-2.6 avatar] patch=${res.status()} dto=${JSON.stringify(mine)}`);
  expect(res.status()).toBeLessThan(300);
  expect(String(mine.avatarUrl), 'the group must carry the avatar the Owner set').toContain(
    `/avatars/conversations/${conv.id}/`,
  );
});

/**
 * FR-4.4 — ack time independent of group size. Locally only 3 seeded users and
 * no fan-out path exist (smoke-realtime.sh: "There is no local equivalent"),
 * so this is informational only: measured, not judged.
 */
test('FR-4.4 (informational) ack time for a 1-member vs 3-member group', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const small = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa8-s-${id}`,
    memberIds: [],
  })) as Conv;
  const big = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa8-b-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${big.id}/members`, { userId: (await findUser(anApi, BINH)).id });
  await anApi.post(`/conversations/${big.id}/members`, { userId: (await findUser(anApi, CHI)).id });

  const time = async (c: string) => {
    const t: number[] = [];
    for (let i = 0; i < 15; i += 1) {
      const s = performance.now();
      await send(anApi, c, `lat-${i}-${id}`);
      t.push(performance.now() - s);
    }
    t.sort((a, b) => a - b);
    return t[7] ?? 0;
  };
  const a = await time(small.id);
  const b = await time(big.id);
  console.log(
    `[FR-4.4 info] median ack 1-member=${a.toFixed(1)}ms 3-member=${b.toFixed(1)}ms diff=${(b - a).toFixed(1)}ms`,
  );
});

/** FR-2.6 "A3 only" for the avatar, plus the field's own shape (D-122: an uploaded avatarKey, or null to clear). */
test('FR-2.6 only the Owner can change the avatar; null clears it', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const anRaw = rawFor(request, await tokenOf(an));
  const binhRaw = rawFor(request, await tokenOf(binh));
  const conv = (await anApi.post('/conversations', {
    kind: 'group',
    name: `qa8-av2-${id}`,
    memberIds: [],
  })) as Conv;
  await anApi.post(`/conversations/${conv.id}/members`, { userId: (await findUser(anApi, BINH)).id });

  // D-122 (release #11, QA-2): the Owner sets the avatar with an uploaded key.
  const avatarOf = async () =>
    ((await anApi.get('/conversations')) as { id: string; avatarUrl?: string | null }[]).find(
      (c) => c.id === conv.id,
    )?.avatarUrl;
  const own = await groupAvatarKey(request, await tokenOf(an), conv.id);
  expect((await anRaw('patch', `/conversations/${conv.id}`, { avatarKey: own.key })).status()).toBeLessThan(
    300,
  );
  const url = await avatarOf();
  expect(url ?? '').toContain(`/avatars/conversations/${conv.id}/`);

  // A Member may not: neither get an upload URL, nor set the Owner's key, nor
  // clear it. A free-text URL is refused for anyone (D-122 retired it).
  const memberUpload = await groupAvatarKey(request, await tokenOf(binh), conv.id);
  const byMember = await binhRaw('patch', `/conversations/${conv.id}`, { avatarKey: own.key });
  const memberClear = await binhRaw('patch', `/conversations/${conv.id}`, { avatarUrl: null });
  const pasted = await anRaw('patch', `/conversations/${conv.id}`, {
    avatarUrl: `https://example.com/own-${id}.png`,
  });
  const bad = await anRaw('patch', `/conversations/${conv.id}`, { avatarUrl: 'javascript:alert(1)' });
  const afterAttempts = await avatarOf();
  console.log(
    `[FR-2.6 avatar authz] memberUpload=${memberUpload.upload} member=${byMember.status()} memberClear=${memberClear.status()} pasted=${pasted.status()} badUrl=${bad.status()} avatar=${afterAttempts}`,
  );
  expect(memberUpload.upload, 'a Member asking for an avatar upload URL').toBeGreaterThanOrEqual(400);
  expect(byMember.status(), 'a Member changing the avatar').toBeGreaterThanOrEqual(400);
  expect(memberClear.status(), 'a Member clearing the avatar').toBeGreaterThanOrEqual(400);
  expect(pasted.status(), 'a pasted avatar URL (D-122)').toBeGreaterThanOrEqual(400);
  expect(bad.status(), 'a non-http(s) avatar').toBeGreaterThanOrEqual(400);
  expect(afterAttempts).toBe(url);

  expect((await anRaw('patch', `/conversations/${conv.id}`, { avatarUrl: null })).status()).toBeLessThan(300);
  expect(await avatarOf(), 'null clears the avatar').toBeNull();
  // Member sees the same group DTO.
  const binhView = (
    (await apiFor(request, await tokenOf(binh)).get('/conversations')) as { id: string; name: string }[]
  ).find((c) => c.id === conv.id);
  expect(binhView?.name).toBe(`qa8-av2-${id}`);
});
