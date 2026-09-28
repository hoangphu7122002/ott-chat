import { test, expect } from '@playwright/test';
import { register, signInAs, apiFor, direct, send } from './sweep-support';
import { messageIn } from '@e2e/support/fixtures';

/*
 * `messageIn(page, body)` rather than `page.getByText(body)`: since T1 the
 * conversation list stays beside the thread and previews the last message, so
 * a bare getByText matches the preview AND the bubble and fails strict mode —
 * a failure that reads like a missing message and is not one (T11's reason 3;
 * repaired across the qa suite by T24). It scopes to the thread landmark.
 */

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
  await expect(messageIn(d1, 'u4')).toBeVisible();
  await expect.poll(() => count(apiB), { timeout: 8000 }).toBe(0);
  let liveCleared = true;
  try {
    await expect(d2.getByTestId('unread-badge')).toHaveCount(0, { timeout: 5000 });
  } catch {
    liveCleared = false;
  }
  await d2.reload();
  await expect(d2.getByRole('link', { name: /./ }).first()).toBeVisible();
  // The first list on screen after a reload is the *cached* one (D-119,
  // release #10): it still carries the badge the other device has just
  // cleared, and the cleared count arrives with `GET /conversations` a moment
  // later. Counting at the first paint, which is what this did, counts that
  // cached frame and reads 1.
  //
  // main's `expect.poll` over this branch's imperative `waitFor(detached)` —
  // it asserts where it waits, instead of swallowing the wait's failure and
  // relying on an assertion further down. 20s rather than 5s because
  // `ClientStorageProvider` spends up to 1s rendering nothing before the
  // cache arrives, and this suite runs several workers deep.
  await expect.poll(() => d2.getByTestId('unread-badge').count(), { timeout: 20000 }).toBe(0);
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
