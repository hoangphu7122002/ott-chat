import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { thread } from '@e2e/support/fixtures';
import { befriend, directOf, openAs, person, runLabel } from './bug-support';
import type { Person } from './bug-support';

/**
 * QA bug sheet — BUG-012: a block cuts interaction, not just message content. After A
 * blocks B, neither sees the other's typing or online state in their 1-1 thread.
 *
 * Messages are already refused with 403 BLOCKED today; the "before the block" controls
 * below show typing and presence DO work between friends, so a red here is the side
 * channels leaking, not a broken selector.
 *
 * Presence caveat: on the local stack the chat socket keeps its connections in the dev
 * server's memory while `GET /presence/:id` reads DynamoDB, so nobody is ever "online"
 * locally. The presence test checks its own control and SKIPS (loudly, with that reason)
 * when the stack cannot show anyone online, rather than passing vacuously.
 */

const TYPING = 'Someone is typing…';
const typingOf = (page: Page) => thread(page).getByTitle(TYPING);

/** Types into the composer for ~`ms`, and says whether the other side's dots ever showed on `watcher`. */
async function typeWhileWatching(typist: Page, watcher: Page, ms: number): Promise<boolean> {
  const box = typist.getByPlaceholder('Message');
  await box.click();
  let typing = true;
  const done = (async () => {
    for (let i = 0; i < ms / 300; i++) {
      await box.pressSequentially('x');
      await typist.waitForTimeout(300);
    }
    typing = false;
  })();
  let seen = false;
  while (typing) {
    if ((await typingOf(watcher).count()) > 0) seen = true;
    await watcher.waitForTimeout(150);
  }
  await done;
  await box.fill('');
  return seen;
}

async function setUp(
  browser: Parameters<typeof openAs>[0],
  request: Parameters<typeof person>[0],
  tag: string,
) {
  const a = await person(request, `${tag}a`);
  const b = await person(request, `${tag}b`);
  await befriend(a, b);
  const conversationId = await directOf(a, b);
  const pa = (await openAs(browser, a.email)).page;
  const pb = (await openAs(browser, b.email)).page;
  await pa.goto(`/c/${conversationId}`);
  await pb.goto(`/c/${conversationId}`);
  await expect(pa.getByPlaceholder('Message')).toBeVisible();
  await expect(pb.getByPlaceholder('Message')).toBeVisible();
  return { a, b, pa, pb, conversationId };
}

/** A blocks B; resolves once chat has heard of it (a message from B is refused, D-120). */
async function block(a: Person, b: Person, conversationId: string): Promise<void> {
  await a.api.put(`/blocks/${b.id}`, {});
  await expect
    .poll(
      () =>
        b.api.status('post', `/conversations/${conversationId}/messages`, {
          clientMsgId: crypto.randomUUID(),
          kind: 'text',
          body: `probe-${runLabel()}`,
        }),
      { timeout: 30_000 },
    )
    .toBe(403);
}

test('[BUG-012] after a block, "is typing" stops in both directions', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const { a, b, pa, pb, conversationId } = await setUp(browser, request, 'b12t');

  // Control: friends see each other typing.
  expect(await typeWhileWatching(pb, pa, 3_000), 'control: A sees B typing before the block').toBe(true);
  expect(await typeWhileWatching(pa, pb, 3_000), 'control: B sees A typing before the block').toBe(true);

  await block(a, b, conversationId);
  await pa.waitForTimeout(6_000); // the control's 5 s typing window runs out

  expect(await typeWhileWatching(pb, pa, 4_000), 'A must not see "B is typing" after blocking B').toBe(false);
  expect(await typeWhileWatching(pa, pb, 4_000), 'B must not see "A is typing" after being blocked').toBe(
    false,
  );
});

test('[BUG-012] after a block, online status stops in both directions', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const { a, b, pa, pb, conversationId } = await setUp(browser, request, 'b12p');

  // Control: do friends see "Active now" on this stack at all?
  const online = await thread(pa)
    .getByText('Active now')
    .waitFor({ state: 'visible', timeout: 15_000 })
    .then(
      () => true,
      () => false,
    );
  test.skip(
    !online,
    'this stack cannot show anyone online (local socket connections are in memory, presence is read from DynamoDB) — run where presence works',
  );
  await expect(thread(pb).getByText('Active now')).toBeVisible({ timeout: 15_000 });

  await block(a, b, conversationId);

  await pa.reload();
  await pb.reload();
  await expect(pa.getByPlaceholder('Message')).toBeVisible();
  await expect(pb.getByPlaceholder('Message')).toBeVisible();
  await pa.waitForTimeout(3_000);
  await expect(thread(pa).getByText('Active now'), 'A’s thread must not say B is active').toHaveCount(0);
  await expect(thread(pb).getByText('Active now'), 'B’s thread must not say A is active').toHaveCount(0);

  // The read itself, not just the label: a blocked pair gets no "online" verdict from the API.
  for (const [viewer, subject] of [
    [a, b],
    [b, a],
  ] as const) {
    const verdict = await viewer.api
      .get(`/presence/${subject.id}`)
      .then((body) => (body as { online?: boolean }).online === true)
      .catch(() => false); // a refusal is also "does not see online"
    expect(verdict, 'GET /presence must not report a blocked counterpart online').toBe(false);
  }
});
