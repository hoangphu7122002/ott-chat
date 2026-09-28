import { test, expect } from '@playwright/test';
import { register, signInAs, apiFor, runId, direct, send } from './sweep-support';

type Msg = { id: string; body: string; seq: number; senderId: string; clientMsgId: string };
const page50 = async (api: ReturnType<typeof apiFor>, c: string) =>
  ((await api.get(`/conversations/${c}/messages?limit=50`)) as { items: Msg[] }).items;

test('UC-01 / FR-3.1 A sends from UI: sending -> sent(#seq); B (online, pane open) sees it without reload', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'uc1A');
  const b = await register(request, 'uc1B');
  const conv = await direct(apiFor(request, a.token), b.id);
  const pageA = await signInAs(browser, a.email, errors);
  const pageB = await signInAs(browser, b.email, errors);
  const wsB: string[] = [];
  pageB.on('websocket', (ws) => {
    wsB.push(`open ${ws.url()}`);
    ws.on('framereceived', (f) => wsB.push(`rx ${String(f.payload).slice(0, 120)}`));
    ws.on('close', () => wsB.push('closed'));
    ws.on('socketerror', (e) => wsB.push(`error ${e}`));
  });
  await pageB.goto(`/c/${conv}`);
  await pageA.goto(`/c/${conv}`);
  const body = `uc01 ${runId()}`;
  await pageA.getByPlaceholder('Message').fill(body);
  await pageA.getByRole('button', { name: 'Send' }).click();
  // optimistic display immediately
  await expect(pageA.getByText(body)).toBeVisible({ timeout: 1000 });
  const bubbleA = pageA.locator('div.max-w-xs', { hasText: body });
  await expect(bubbleA).toContainText(/#\d+/, { timeout: 5000 });
  const stored = await page50(apiFor(request, b.token), conv);
  expect(stored.filter((m) => m.body === body)).toHaveLength(1);
  let seenLive = true;
  try {
    await expect(pageB.getByText(body)).toBeVisible({ timeout: 10000 });
  } catch {
    seenLive = false;
  }
  console.log('B saw it live (no reload):', seenLive);
  console.log('B websocket activity:', wsB.slice(0, 10));
  await pageB.reload();
  await expect(pageB.getByText(body), 'after reload B has it').toBeVisible();
  console.log('console errors:', [...new Set(errors)]);
  expect(seenLive, 'FR-3.1 online recipient sees message without reloading').toBe(true);
});

test('FR-3.3 display follows server seq', async ({ browser, request }) => {
  const errors: string[] = [];
  const a = await register(request, 'ordA');
  const b = await register(request, 'ordB');
  const apiA = apiFor(request, a.token);
  const apiB = apiFor(request, b.token);
  const conv = await direct(apiA, b.id);
  const tag = runId();
  // interleave senders, fire concurrently
  const sent = await Promise.all(
    Array.from({ length: 8 }, (_, i) => send(i % 2 ? apiB : apiA, conv, `ord-${tag}-${i}`)),
  );
  const bySeq = [...sent].sort((x, y) => x.seq - y.seq).map((s) => s.seq);
  const pageB = await signInAs(browser, b.email, errors);
  await pageB.goto(`/c/${conv}`);
  await expect(pageB.getByText(`ord-${tag}-7`)).toBeVisible();
  const shown = await pageB.locator('div.max-w-xs').allInnerTexts();
  const shownSeqs = shown.map((t) => Number(/#(\d+)/.exec(t)?.[1]));
  console.log('seqs from server (sorted):', bySeq, 'displayed:', shownSeqs);
  console.log('console errors:', [...new Set(errors)]);
  expect(shownSeqs).toEqual(bySeq);
});

test('FR-3.6 offline recipient gets every missed message on next sign-in', async ({ browser, request }) => {
  const errors: string[] = [];
  const a = await register(request, 'offA');
  const b = await register(request, 'offB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const tag = runId();
  for (let i = 0; i < 5; i++) await send(apiA, conv, `missed-${tag}-${i}`);
  const pageB = await signInAs(browser, b.email, errors);
  await expect(pageB.locator(`a[href="/c/${conv}"]`)).toBeVisible();
  await pageB.locator(`a[href="/c/${conv}"]`).click();
  for (let i = 0; i < 5; i++) await expect(pageB.getByText(`missed-${tag}-${i}`)).toBeVisible();
  console.log('console errors:', [...new Set(errors)]);
});

test('FR-3.8 retry with same clientMsgId does not duplicate', async ({ request }) => {
  const a = await register(request, 'dupA');
  const b = await register(request, 'dupB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const req = { kind: 'text', body: `dup ${runId()}`, clientMsgId: crypto.randomUUID() };
  const r1 = (await apiA.post(`/conversations/${conv}/messages`, req)) as Msg;
  const r2 = (await apiA.post(`/conversations/${conv}/messages`, req)) as Msg;
  const [r3, r4] = (await Promise.all([
    apiA.post(`/conversations/${conv}/messages`, req),
    apiA.post(`/conversations/${conv}/messages`, req),
  ])) as Msg[];
  console.log('seqs', r1.seq, r2.seq, r3!.seq, r4!.seq);
  expect(new Set([r1.seq, r2.seq, r3!.seq, r4!.seq]).size).toBe(1);
  expect((await page50(apiA, conv)).filter((m) => m.body === req.body)).toHaveLength(1);
});

test('UC-01 3b non-member send -> 403, nothing stored; direct conv idempotent', async ({ request }) => {
  const a = await register(request, 'nmA');
  const b = await register(request, 'nmB');
  const c = await register(request, 'nmC');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const again = await direct(apiA, b.id);
  const fromB = await direct(apiFor(request, b.token), a.id);
  console.log('direct ids', conv, again, fromB);
  const body = `intruder ${runId()}`;
  const st = await apiFor(request, c.token).status('post', `/conversations/${conv}/messages`, {
    kind: 'text',
    body,
    clientMsgId: crypto.randomUUID(),
  });
  const readSt = (
    await request.get(`/api/v1/conversations/${conv}/messages`, {
      headers: { Authorization: `Bearer ${c.token}` },
    })
  ).status();
  console.log('non-member send', st, 'read', readSt);
  expect(st).toBe(403);
  expect(readSt).toBe(403);
  expect((await page50(apiA, conv)).some((m) => m.body === body)).toBe(false);
  expect(again).toBe(conv);
  expect(fromB).toBe(conv);
});

test('FR-3.7 read state: B opens conversation -> A sees "Seen by 1"; unread before', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'rdA');
  const b = await register(request, 'rdB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const m = await send(apiA, conv, `read-me ${runId()}`);
  const members = async () =>
    (
      (await apiA.get(`/conversations/${conv}/members`)) as {
        items: { userId: string; lastReadSeq: number }[];
      }
    ).items;
  const before = (await members()).find((x) => x.userId === b.id)!.lastReadSeq;
  const pageA = await signInAs(browser, a.email, errors);
  await pageA.goto(`/c/${conv}`);
  await expect(pageA.getByText(/read-me/)).toBeVisible();
  const seenBefore = await pageA.getByText(/Seen by/).count();
  const pageB = await signInAs(browser, b.email, errors);
  await pageB.goto(`/c/${conv}`);
  await expect(pageB.getByText(/read-me/)).toBeVisible();
  await expect
    .poll(async () => (await members()).find((x) => x.userId === b.id)!.lastReadSeq, { timeout: 8000 })
    .toBeGreaterThanOrEqual(m.seq);
  let liveSeen = true;
  try {
    await expect(pageA.getByText('Seen by 1')).toBeVisible({ timeout: 8000 });
  } catch {
    liveSeen = false;
  }
  await pageA.reload();
  await expect(pageA.getByText('Seen by 1'), 'after reload').toBeVisible();
  console.log(
    'B lastReadSeq before',
    before,
    'msg seq',
    m.seq,
    '; A seen-by before B opened:',
    seenBefore,
    '; A saw it update live:',
    liveSeen,
  );
  console.log('console errors:', [...new Set(errors)]);
  expect(before).toBeLessThan(m.seq);
  expect(seenBefore).toBe(0);
});
