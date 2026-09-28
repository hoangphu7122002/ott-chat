import { test, expect } from '@playwright/test';
import { apiFor, messageIn } from '@e2e/support/fixtures';
import { register, signInUi } from '@e2e/qa/privacy-support';

/** Q-6: exact sweep-08 shape, with an in-page trace of every badge change after reload. */
test('M1c sweep-08 shape traced', async ({ browser, request }) => {
  const a = await register(request, 'm1ca');
  const b = await register(request, 'm1cb');
  const apiA = apiFor(request, a.token);
  const apiB = apiFor(request, b.token);
  const conv = ((await apiA.post('/conversations', { kind: 'direct', userId: b.id })) as { id: string }).id;
  const send = (api: typeof apiA, body: string) =>
    api.post(`/conversations/${conv}/messages`, { kind: 'text', body, clientMsgId: crypto.randomUUID() });
  for (let i = 0; i < 4; i++) await send(apiA, `u${i}`);
  await send(apiB, 'b-own');
  await send(apiA, 'u4');
  const unread = async () =>
    ((await apiB.get('/conversations')) as { id: string; unreadCount: number }[]).find((c) => c.id === conv)!
      .unreadCount;
  const d2 = await (await browser.newContext()).newPage();
  await d2.goto('/');
  await signInUi(d2, b.email);
  await expect(d2.getByTestId('unread-badge')).toBeVisible();
  const d1 = await (await browser.newContext()).newPage();
  await d1.goto('/');
  await signInUi(d1, b.email);
  await d1.goto(`/c/${conv}`);
  await expect(messageIn(d1, 'u4')).toBeVisible();
  await expect.poll(unread, { timeout: 8000 }).toBe(0);
  await d2.waitForTimeout(5000); // like sweep-08's toHaveCount(0, 5000) wait
  const liveBadge = await d2.getByTestId('unread-badge').allInnerTexts();
  await d2.addInitScript(() => {
    const w = window as unknown as { __trace: string[] };
    w.__trace = [];
    let last = '';
    const snap = () => {
      const badges = Array.from(document.querySelectorAll('[data-testid="unread-badge"]')).map(
        (e) => (e as HTMLElement).innerText,
      );
      // The conversation rows are in the shell's `<aside>`; `main` is the
      // thread pane beside them, so `main a` counted zero of them (T30).
      const rows = document.querySelectorAll('nav[aria-label="Conversations"] a').length;
      const s = `rows=${rows} badges=${JSON.stringify(badges)} loading=${/Loading/.test(document.body?.innerText ?? '')}`;
      if (s !== last) {
        last = s;
        w.__trace.push(`${performance.now().toFixed(0)}ms ${s}`);
      }
    };
    new MutationObserver(snap).observe(document, { subtree: true, childList: true, characterData: true });
    setInterval(snap, 10);
  });
  await d2.reload();
  await d2.waitForTimeout(4000);
  const trace = await d2.evaluate(() => (window as unknown as { __trace: string[] }).__trace);
  console.log(
    '[M1c] badge before reload (live):',
    JSON.stringify(liveBadge),
    'server unread',
    await unread(),
  );
  console.log('[M1c] trace:\n  ' + trace.join('\n  '));
  expect(await d2.getByTestId('unread-badge').count()).toBe(0);
});
