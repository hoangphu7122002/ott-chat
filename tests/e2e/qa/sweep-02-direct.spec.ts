import { test, expect } from '@playwright/test';
import { register, signInAs, apiFor, runId, direct, send } from './sweep-support';
import { messageIn, thread } from '@e2e/support/fixtures';
import { LIVE_PUSH, bodiesInThread, bubble } from './ui-support';

/*
 * `messageIn(page, body)` rather than `page.getByText(body)`: since T1 the
 * conversation list stays beside the thread and previews the last message, so
 * a bare getByText matches the preview AND the bubble and fails strict mode —
 * a failure that reads like a missing message and is not one (T11's reason 3;
 * repaired across the qa suite by T24). It scopes to the thread landmark.
 */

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
  await expect(messageIn(pageA, body)).toBeVisible({ timeout: 1000 });
  // "the send landed" used to be read off `#<seq>` under the bubble. That was
  // `message.seq`, an internal ordering number printed where a messenger prints
  // a time; the redesign took it out of the DOM on purpose and a test waiting
  // for it was waiting for a defect. The event is the same one: the optimistic
  // `Sending…` clears when the server has answered (T24).
  await expect(bubble(pageA, body).getByText('Sending…')).toHaveCount(0, { timeout: 5000 });
  const stored = await page50(apiFor(request, b.token), conv);
  expect(stored.filter((m) => m.body === body)).toHaveLength(1);
  let seenLive = true;
  try {
    await expect(messageIn(pageB, body)).toBeVisible({ timeout: 10000 });
  } catch {
    seenLive = false;
  }
  console.log('B saw it live (no reload):', seenLive);
  console.log('B websocket activity:', wsB.slice(0, 10));
  await pageB.reload();
  await expect(messageIn(pageB, body), 'after reload B has it').toBeVisible();
  console.log('console errors:', [...new Set(errors)]);
  // FR-3.1's "without reloading" is the WebSocket, which does not run locally
  // (ADR-004). The reload assertion above it is unconditional and still proves
  // the message was stored and delivered. Set E2E_LIVE_PUSH=1 to assert live.
  if (LIVE_PUSH) {
    expect(seenLive, 'FR-3.1 online recipient sees message without reloading').toBe(true);
  } else {
    test.info().annotations.push({
      type: 'not-asserted',
      description: `live delivery not checked: no WebSocket push locally (ADR-004). Observed seenLive=${seenLive}.`,
    });
  }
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
  await expect(messageIn(pageB, `ord-${tag}-7`)).toBeVisible();
  // FR-3.3 is "display follows server seq", and it used to be checked by
  // reading `#<seq>` out of each bubble. That number is gone from the DOM by
  // design — it is `message.seq`, an internal ordering column printed where a
  // messenger prints a time — so the requirement is checked by what it means:
  // the order the bodies appear in must be the order the server's seqs put them
  // in. Strictly stronger than the old assertion, which would have passed on a
  // correctly-numbered but wrongly-ordered list (T24).
  const expectedOrder = sent
    .map((s, i) => ({ seq: s.seq, body: `ord-${tag}-${i}` }))
    .sort((x, y) => x.seq - y.seq)
    .map((x) => x.body);
  const shown = (await bodiesInThread(pageB)).filter((t) => t.startsWith(`ord-${tag}-`));
  console.log('seqs from server (sorted):', bySeq, 'displayed bodies:', shown);
  console.log('console errors:', [...new Set(errors)]);
  expect(shown).toEqual(expectedOrder);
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
  for (let i = 0; i < 5; i++) await expect(messageIn(pageB, `missed-${tag}-${i}`)).toBeVisible();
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
  await expect(thread(pageA).getByText(/read-me/)).toBeVisible();
  // `aria-label="seen by <count>"`, not the visible text: the read mark now
  // names one or two readers — "Seen by Bình" — and only falls back to a
  // number above that (`ReadIndicator`, NAMED_READER_LIMIT). The count is the
  // requirement; which of the two forms renders is a presentation decision.
  // The label carries the count at every reader count, so this is the
  // assertion that keeps meaning FR-3.7 (T24).
  const seenBefore = await pageA.getByLabel(/^seen by /).count();
  const pageB = await signInAs(browser, b.email, errors);
  await pageB.goto(`/c/${conv}`);
  await expect(thread(pageB).getByText(/read-me/)).toBeVisible();
  await expect
    .poll(async () => (await members()).find((x) => x.userId === b.id)!.lastReadSeq, { timeout: 8000 })
    .toBeGreaterThanOrEqual(m.seq);
  let liveSeen = true;
  try {
    await expect(pageA.getByLabel('seen by 1')).toBeVisible({ timeout: 8000 });
  } catch {
    liveSeen = false;
  }
  await pageA.reload();
  await expect(pageA.getByLabel('seen by 1'), 'after reload').toBeVisible();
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
