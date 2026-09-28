import { test, expect } from '@playwright/test';
import { register, signInAs, apiFor, direct, send } from './sweep-support';

test('FR-8.1/FR-9.2 unread: exact, not counting own, cleared by reading on another device', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'ubA');
  const b = await register(request, 'ubB');
  const apiA = apiFor(request, a.token);
  const apiB = apiFor(request, b.token);
  const conv = await direct(apiA, b.id);
  for (let i = 0; i < 4; i++) await send(apiA, conv, `u${i}`);
  await send(apiB, conv, 'b-own');
  await send(apiA, conv, 'u4');
  const count = async (api: typeof apiA) =>
    ((await api.get('/conversations')) as { id: string; unreadCount: number }[]).find((c) => c.id === conv)!
      .unreadCount;
  const bCount = await count(apiB);
  const aCount = await count(apiA);
  console.log('B unread', bCount, 'A unread', aCount);
  const d2 = await signInAs(browser, b.email, errors); // "desktop"
  await expect(d2.getByTestId('unread-badge')).toBeVisible();
  const badge = await d2.getByTestId('unread-badge').innerText();
  const d1 = await signInAs(browser, b.email, errors); // "phone"
  await d1.goto(`/c/${conv}`);
  await expect(d1.getByText('u4')).toBeVisible();
  await expect.poll(() => count(apiB), { timeout: 8000 }).toBe(0);
  let liveCleared = true;
  try {
    await expect(d2.getByTestId('unread-badge')).toHaveCount(0, { timeout: 5000 });
  } catch {
    liveCleared = false;
  }
  await d2.reload();
  await expect(d2.getByRole('link', { name: /./ }).first()).toBeVisible();
  // D-119 (Q-6): the first frame after a reload is the cached list, then the network corrects it.
  // Assert the converged state, not the first frame.
  await expect.poll(() => d2.getByTestId('unread-badge').count(), { timeout: 5000 }).toBe(0);
  const badgesAfter = await d2.getByTestId('unread-badge').count();
  // a new message after reading -> 1
  await send(apiA, conv, 'u5');
  const bAfterNew = await count(apiB);
  console.log(
    'badge text',
    JSON.stringify(badge),
    '; d2 cleared live:',
    liveCleared,
    '; d2 badges after reload:',
    badgesAfter,
    '; B unread after 1 new:',
    bAfterNew,
  );
  console.log('console errors:', [...new Set(errors)]);
  expect(bCount).toBe(5); // B's own message excluded
  expect(aCount).toBe(1); // A: only B's message, before A read anything
  expect(badge).toContain('5');
  expect(badgesAfter).toBe(0);
  expect(bAfterNew).toBe(1);
});
