import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { apiFor, messageIn } from '@e2e/support/fixtures';
import { conversationNamed } from '@e2e/qa/ui-support';
import { register, signInUi } from '@e2e/qa/privacy-support';

/** Q-6 measurement: reload → time until UI matches the server. Run with --repeat-each=5. */

async function pollUntil(
  page: Page,
  probe: () => Promise<boolean>,
  limitMs: number,
): Promise<{ ms: number; samples: string[] }> {
  const t0 = Date.now();
  const samples: string[] = [];
  while (Date.now() - t0 < limitMs) {
    const ok = await probe().catch(() => false);
    samples.push(`${Date.now() - t0}:${ok ? 1 : 0}`);
    if (ok) return { ms: Date.now() - t0, samples };
    await page.waitForTimeout(50);
  }
  return { ms: -1, samples };
}

test('M1 sweep-08 shape: unread read on device 1, device 2 reload → badge 0', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'm1a');
  const b = await register(request, 'm1b');
  const apiA = apiFor(request, a.token);
  const conv = ((await apiA.post('/conversations', { kind: 'direct', userId: b.id })) as { id: string }).id;
  for (let i = 0; i < 3; i++)
    await apiA.post(`/conversations/${conv}/messages`, {
      kind: 'text',
      body: `m${i}`,
      clientMsgId: crypto.randomUUID(),
    });
  const d2 = await (await browser.newContext()).newPage();
  await d2.goto('/');
  await signInUi(d2, b.email);
  await expect(d2.getByTestId('unread-badge')).toBeVisible();
  await d2.waitForTimeout(1500);
  await d2.goto('about:blank'); // device 2 away before the read: misses the live read-state frame
  const d1 = await (await browser.newContext()).newPage();
  await d1.goto('/');
  await signInUi(d1, b.email);
  await d1.goto(`/c/${conv}`);
  await expect(messageIn(d1, 'm2')).toBeVisible();
  await expect
    .poll(
      async () =>
        (
          (await apiFor(request, b.token).get('/conversations')) as { id: string; unreadCount: number }[]
        ).find((c) => c.id === conv)!.unreadCount,
      { timeout: 8000 },
    )
    .toBe(0);
  const t0 = Date.now();
  await d2.goto('/');
  const firstPaint = await pollUntil(
    d2,
    // The list has painted = the direct row for A is on screen. Scoped to the
    // rows (T30): A's display name is also the thread header's title once the
    // conversation is open, and `getByText` cannot tell the two apart.
    async () => (await conversationNamed(d2, a.email.split('@')[0]!).count()) > 0,
    15000,
  );
  const staleAtFirstPaint = await d2.getByTestId('unread-badge').count();
  const match = await pollUntil(d2, async () => (await d2.getByTestId('unread-badge').count()) === 0, 15000);
  console.log(
    `[M1] listVisible=${firstPaint.ms}ms staleBadgeAtFirstPaint=${staleAtFirstPaint} matchAfterListVisible=${match.ms}ms totalFromNav=${Date.now() - t0}ms`,
  );
  expect(match.ms).toBeGreaterThanOrEqual(0);
});

test('M1b sweep-08 exact shape (device 2 stays open on /): unread read on device 1, device 2 reload → badge 0', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'm1a');
  const b = await register(request, 'm1b');
  const apiA = apiFor(request, a.token);
  const conv = ((await apiA.post('/conversations', { kind: 'direct', userId: b.id })) as { id: string }).id;
  for (let i = 0; i < 3; i++)
    await apiA.post(`/conversations/${conv}/messages`, {
      kind: 'text',
      body: `m${i}`,
      clientMsgId: crypto.randomUUID(),
    });
  const d2 = await (await browser.newContext()).newPage();
  await d2.reload();
  await signInUi(d2, b.email);
  await expect(d2.getByTestId('unread-badge')).toBeVisible();
  await d2.waitForTimeout(1500);
  const d1 = await (await browser.newContext()).newPage();
  await d1.goto('/');
  await signInUi(d1, b.email);
  await d1.goto(`/c/${conv}`);
  await expect(messageIn(d1, 'm2')).toBeVisible();
  await expect
    .poll(
      async () =>
        (
          (await apiFor(request, b.token).get('/conversations')) as { id: string; unreadCount: number }[]
        ).find((c) => c.id === conv)!.unreadCount,
      { timeout: 8000 },
    )
    .toBe(0);
  const t0 = Date.now();
  await d2.reload();
  const firstPaint = await pollUntil(
    d2,
    // The list has painted = the direct row for A is on screen. Scoped to the
    // rows (T30): A's display name is also the thread header's title once the
    // conversation is open, and `getByText` cannot tell the two apart.
    async () => (await conversationNamed(d2, a.email.split('@')[0]!).count()) > 0,
    15000,
  );
  const staleAtFirstPaint = await d2.getByTestId('unread-badge').count();
  const match = await pollUntil(d2, async () => (await d2.getByTestId('unread-badge').count()) === 0, 15000);
  console.log(
    `[M1b] listVisible=${firstPaint.ms}ms staleBadgeAtFirstPaint=${staleAtFirstPaint} matchAfterListVisible=${match.ms}ms totalFromNav=${Date.now() - t0}ms`,
  );
  expect(match.ms).toBeGreaterThanOrEqual(0);
});

test('M2 react-09 shape: retracted while device 2 away, device 2 reloads the open conversation', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'm2a');
  const b = await register(request, 'm2b');
  const apiA = apiFor(request, a.token);
  const conv = ((await apiA.post('/conversations', { kind: 'direct', userId: b.id })) as { id: string }).id;
  const body = `PRIVRETRACT ${Date.now()}`;
  const sent = (await apiA.post(`/conversations/${conv}/messages`, {
    kind: 'text',
    body,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };
  await apiA.post(`/conversations/${conv}/messages`, {
    kind: 'text',
    body: 'newer one',
    clientMsgId: crypto.randomUUID(),
  });
  const d2 = await (await browser.newContext()).newPage();
  await d2.goto('/');
  await signInUi(d2, b.email);
  await d2.goto(`/c/${conv}`);
  await expect(messageIn(d2, body)).toBeVisible();
  await d2.waitForTimeout(1500);
  await d2.goto('about:blank');
  const r = await request.fetch(`/api/v1/conversations/${conv}/messages/${sent.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${a.token}` },
    data: {},
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const t0 = Date.now();
  await d2.goto(`/c/${conv}`);
  const firstPaint = await pollUntil(d2, async () => (await messageIn(d2, 'newer one').count()) > 0, 15000);
  const staleBody = await messageIn(d2, body).count();
  const match = await pollUntil(
    d2,
    async () => (await messageIn(d2, body).count()) === 0 && (await d2.getByText(/retracted/i).count()) > 0,
    20000,
  );
  await d2.waitForTimeout(3000);
  const bodyLater = await messageIn(d2, body).count();
  console.log(
    `[M2] paneVisible=${firstPaint.ms}ms staleBodyAtFirstPaint=${staleBody} matchAfterPaneVisible=${match.ms}ms bodyStillVisible+3s=${bodyLater} totalFromNav=${Date.now() - t0}ms`,
  );
  expect(match.ms).toBeGreaterThanOrEqual(0);
});
