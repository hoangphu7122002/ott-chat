import { test, expect } from '@playwright/test';
import { register, signInAs, apiFor, runId, direct, send } from './sweep-support';
import { messageIn } from '@e2e/support/fixtures';
import { ASYNC_CONSUMER, react, screenText } from './ui-support';

/*
 * `messageIn(page, body)` rather than `page.getByText(body)`: since T1 the
 * conversation list stays beside the thread and previews the last message, so
 * a bare getByText matches the preview AND the bubble and fails strict mode —
 * a failure that reads like a missing message and is not one (T11's reason 3;
 * repaired across the qa suite by T24). It scopes to the thread landmark.
 */

type Msg = { id: string; body: string; seq: number; retractedAt?: string; retractedReason?: string };
const page50 = async (api: ReturnType<typeof apiFor>, c: string) =>
  ((await api.get(`/conversations/${c}/messages?limit=50`)) as { items: Msg[] }).items;

test('FR-7 tier 1 (D-116): banned term refused at send, never stored', async ({ request }) => {
  const a = await register(request, 'modA');
  const b = await register(request, 'modB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const body = `this is a scam ${runId()}`;
  const r = await request.post(`/api/v1/conversations/${conv}/messages`, {
    headers: { Authorization: `Bearer ${a.token}` },
    data: { kind: 'text', body, clientMsgId: crypto.randomUUID() },
  });
  console.log('tier-1 send ->', r.status(), await r.text());
  const stored = (await page50(apiFor(request, b.token), conv)).filter((m) => m.body.includes('scam'));
  console.log('stored for B:', stored);
  expect(r.status()).toBe(403);
  expect(stored).toHaveLength(0);
});

test('FR-7 tier 1 via UI: sender told why', async ({ browser, request }) => {
  const errors: string[] = [];
  const a = await register(request, 'modUA');
  const b = await register(request, 'modUB');
  const conv = await direct(apiFor(request, a.token), b.id);
  const pageA = await signInAs(browser, a.email, errors);
  await pageA.goto(`/c/${conv}`);
  await pageA.getByPlaceholder('Message').fill(`you idiot ${runId()}`);
  await pageA.getByRole('button', { name: 'Send' }).click();
  await pageA.waitForTimeout(3000);
  const pane = await screenText(pageA);
  console.log('A pane after banned send:', JSON.stringify(pane));
  console.log('console errors:', [...new Set(errors)]);
  expect(pane, 'sender should be told why (policy / not allowed)').toMatch(
    /not allowed|violat|policy|banned|moderat|inappropriate/i,
  );
});

test('FR-7 tier 2: later retracted with reason (needs async consumer)', async ({ request }) => {
  // The title always said so. Tier 2 is retracted by a consumer behind
  // SNS → SQS → Lambda, none of which `make dev-up` starts (ADR-004), so the
  // fifteen-second poll below can only ever time out here.
  test.skip(
    !ASYNC_CONSUMER,
    'tier-2 moderation is an asynchronous SNS/SQS consumer that does not run locally; set E2E_ASYNC_CONSUMER=1 against a deployed stack',
  );
  const a = await register(request, 'mod2A');
  const b = await register(request, 'mod2B');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const m = await send(apiA, conv, `that is fraud ${runId()}`);
  let got: Msg | undefined;
  for (let i = 0; i < 15; i++) {
    got = (await page50(apiFor(request, b.token), conv)).find((x) => x.id === m.id);
    if (got?.retractedAt) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log('tier-2 message after 15s:', JSON.stringify(got));
  test.info().annotations.push({
    type: 'verdict-hint',
    description: got?.retractedAt ? 'retracted' : 'not retracted',
  });
  expect(got?.retractedAt, 'retracted within 15s').toBeTruthy();
});

test('FR-8.1 unread badge on the conversation, accurate immediately', async ({ browser, request }) => {
  const errors: string[] = [];
  const a = await register(request, 'bdgA');
  const b = await register(request, 'bdgB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  for (let i = 0; i < 3; i++) await send(apiA, conv, `unread ${i}`);
  const pageB = await signInAs(browser, b.email, errors);
  const row = pageB.locator(`a[href="/c/${conv}"]`);
  await expect(row).toBeVisible();
  const rowText = await row.innerText();
  const convs = await apiFor(request, b.token).get('/conversations');
  console.log('B list row:', JSON.stringify(rowText), '; /conversations ->', JSON.stringify(convs));
  console.log('console errors:', [...new Set(errors)]);
  expect(rowText, 'row shows unread count 3').toMatch(/\b3\b/);
});

test('FR-8.2 notified when someone reacts to your message', async ({ browser, request }) => {
  const errors: string[] = [];
  const a = await register(request, 'rnA');
  const b = await register(request, 'rnB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const target = `react to me ${runId()}`;
  const m = await send(apiA, conv, target);
  const pageB = await signInAs(browser, b.email, errors);
  await pageB.goto(`/c/${conv}`);
  // The six emoji are behind an "Add reaction" trigger now rather than an
  // always-on row under every bubble — a tap is open-then-choose (T24).
  await expect(messageIn(pageB, target)).toBeVisible({ timeout: 15000 });
  await react(pageB, target, 'heart');
  await expect
    .poll(async () => JSON.stringify((await page50(apiA, conv)).find((x) => x.id === m.id)))
    .toContain('heart');
  const pageA = await signInAs(browser, a.email, errors);
  await pageA.waitForTimeout(2000);
  const body = await pageA.locator('body').innerText();
  console.log('A home after B reacted:', JSON.stringify(body));
  console.log('console errors:', [...new Set(errors)]);
  expect(body).toMatch(/react|notification/i);
});

test('FR-9.3 GET /v1/sync?since=<seq> returns changes since', async ({ request }) => {
  const a = await register(request, 'syncA');
  const b = await register(request, 'syncB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const first = await send(apiA, conv, 'before');
  const later = await send(apiA, conv, `after ${runId()}`);
  const r = await request.get(`/api/v1/sync?since=${first.seq}`, {
    headers: { Authorization: `Bearer ${b.token}` },
  });
  const text = await r.text();
  console.log('GET /sync ->', r.status(), text.slice(0, 300));
  expect(r.status()).toBe(200);
  expect(text).toContain(later.id);
});

test('FR-9.1/9.2 two devices for B: both get history; read on one reflected for the other', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'mdA');
  const b = await register(request, 'mdB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const d1 = await signInAs(browser, b.email, errors);
  const d2 = await signInAs(browser, b.email, errors);
  await d1.goto(`/c/${conv}`);
  await d2.goto('/');
  const body = `multi ${runId()}`;
  const m = await send(apiA, conv, body);
  let d1Live = true;
  try {
    await expect(messageIn(d1, body)).toBeVisible({ timeout: 8000 });
  } catch {
    d1Live = false;
  }
  await d1.reload();
  await expect(messageIn(d1, body)).toBeVisible();
  // d1 read it; server read state is per user
  const members = async () =>
    (
      (await apiA.get(`/conversations/${conv}/members`)) as {
        items: { userId: string; lastReadSeq: number }[];
      }
    ).items;
  await expect
    .poll(async () => (await members()).find((x) => x.userId === b.id)!.lastReadSeq, { timeout: 8000 })
    .toBeGreaterThanOrEqual(m.seq);
  // device 2 sees the same read state via its own token
  const d2Token = await d2.evaluate(() => localStorage.getItem('ott.auth.token'));
  const d2Members = (await apiFor(request, d2Token!).get(`/conversations/${conv}/members`)) as {
    items: { userId: string; lastReadSeq: number }[];
  };
  const d2Row = await d2.locator(`a[href="/c/${conv}"]`).innerText();
  console.log(
    'd1 live delivery:',
    d1Live,
    '; d2 sees B lastReadSeq',
    d2Members.items.find((x) => x.userId === b.id)?.lastReadSeq,
    '>= msg',
    m.seq,
    '; d2 row:',
    JSON.stringify(d2Row),
  );
  console.log('console errors:', [...new Set(errors)]);
  expect(d2Members.items.find((x) => x.userId === b.id)!.lastReadSeq).toBeGreaterThanOrEqual(m.seq);
});
