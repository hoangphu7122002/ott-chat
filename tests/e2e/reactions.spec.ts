import { expect, test } from '@playwright/test';
import {
  AN,
  apiFor,
  groupWith,
  history,
  messageIn,
  runId,
  signedInPage,
  thread,
  tokenOf,
} from './support/fixtures';

/**
 * T9 — **the proof that a reaction survives the trip**, not that either end of
 * it is individually correct.
 *
 * Reactions shipped in release #7 and had never once worked from a browser.
 * The web client PUT `{ code }`; the chat service's zod schema expected
 * `{ reaction }`; every write answered 400. It survived a release because the
 * *read* path was right — reactions seeded straight into Postgres rendered
 * perfectly — and because the failing write is invisible: the pill is drawn
 * optimistically and correctly reverted about 100ms later, which looks like a
 * mis-tap.
 *
 * Every gate was green throughout. The handler's unit test posted the body the
 * handler expected. The client's tests ran against `chatService.mock.ts`, which
 * takes a `code` argument and never serialises anything. Neither is wrong; the
 * defect lived in the space between them, which is `docs/ops/servant-findings.md`
 * **F-16** exactly — "a value correct at both ends, and no way to travel
 * between them". F-16's remedy is one test that carries a value the whole way,
 * through the real wire.
 *
 * So this test never writes the request body. It **clicks the picker** and lets
 * `chatService.real.ts` serialise whatever it believes the shape to be, then
 * reads the wire response and the stored row. A rename on either side — or a
 * fourth place the shape gets written — fails here even if both sides still
 * compile and every unit test still passes.
 *
 * Needs the local stack up, mocks off, same as `chat-flow.spec.ts`.
 */

const REACTION_PILL = /^like 1/;

/**
 * Sign-in is `support/fixtures.ts`'s again (T11).
 *
 * T9 had to keep a local copy: the shared helper waited for a `Sign out` button
 * that T1 had moved behind the Profile entry, and editing a file four other
 * specs depend on was outside a reaction-contract ticket. The local copy already
 * waited for the right thing — the shell's conversation-list landmark — so T11
 * did not invent that wait so much as promote it, and this file goes back to the
 * shared fixture. One sign-in, one selector, one place to fix it next time.
 */

test('a reaction tapped in the browser reaches the database and is still there after a reload', async ({
  browser,
}) => {
  const page = await signedInPage(browser, AN);
  const api = apiFor(page.request, await tokenOf(page));
  const id = runId();

  const conversationId = await groupWith(api, `t9 reactions ${id}`, ['binh']);
  const body = `reaction target ${id}`;

  await test.step('send a message through the UI', async () => {
    await page.goto(`/c/${conversationId}`);
    await page.getByPlaceholder('Message').fill(body);
    await page.getByRole('button', { name: 'Send' }).click();
    // Scoped to the thread pane — the list pane beside it previews the same
    // body, so an unscoped `getByText` matches twice (T11).
    await expect(messageIn(page, body)).toBeVisible();
    // Confirmed by the server, not merely optimistic — a message with no real
    // id cannot be reacted to, and `MessageFooter` refuses to try.
    await expect(thread(page).getByText('Sending…')).toHaveCount(0);
  });

  const status = await test.step('tap a reaction, and read the status off the wire', async () => {
    await page.getByRole('button', { name: 'Add reaction' }).last().click();

    // The response is captured rather than inferred from the UI: the pill
    // appears optimistically whether the call succeeds or fails, so the pill
    // alone proved nothing for a whole release. The request this waits for is
    // the one the real client built — this test never states its shape.
    const [response] = await Promise.all([
      page.waitForResponse(
        (candidate) => candidate.request().method() === 'PUT' && candidate.url().endsWith('/reactions'),
      ),
      page.getByRole('button', { name: 'react like' }).click(),
    ]);
    return response.status();
  });

  expect(status, 'PUT …/reactions must be accepted, not 400 as it was from release #7 to T9').toBe(204);

  await test.step('the row is stored — the server says so, not the optimistic store', async () => {
    const messages = await history(api, conversationId);
    const message = messages.find((candidate) => candidate.body === body);
    expect(message, 'the message this test sent should be in history').toBeDefined();
    expect(message?.reactions).toEqual([{ code: 'like', count: 1, mine: true }]);
  });

  await test.step('and it is still there after a reload, drawn from the server', async () => {
    await page.reload();
    await expect(messageIn(page, body)).toBeVisible();
    // The reverting pill of the old defect was gone well inside 100ms. A pill
    // that is still here after a full reload is one the database holds.
    await expect(page.getByRole('button', { name: REACTION_PILL })).toBeVisible();
  });

  await page.context().close();
});

/**
 * The second half of the same defect, and the half the merge re-decided.
 *
 * The picker has always offered `haha`. The chat domain's vocabulary said
 * `laugh`, so even with the field name fixed that one button went on failing,
 * with a *different* 400 nobody would have looked for. T9 translated it in
 * `chatService.real.ts`; main fixed it from the other end (`6b46018`), moving
 * the domain to `haha` as **FR-6.5 names it**, with a forward-only migration
 * renaming the `laugh` rows already stored. That is the version that survived,
 * so the code now goes out and comes back unchanged — and this test is what
 * would catch a translation being reintroduced on either side.
 */
test('the picker’s `haha` reaches the domain unchanged, and is stored as `haha`', async ({ browser }) => {
  const page = await signedInPage(browser, AN);
  const api = apiFor(page.request, await tokenOf(page));
  const id = runId();

  const conversationId = await groupWith(api, `t9 haha ${id}`, ['binh']);
  const body = `haha target ${id}`;

  await page.goto(`/c/${conversationId}`);
  await page.getByPlaceholder('Message').fill(body);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(messageIn(page, body)).toBeVisible();
  await expect(thread(page).getByText('Sending…')).toHaveCount(0);

  await page.getByRole('button', { name: 'Add reaction' }).last().click();
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) => candidate.request().method() === 'PUT' && candidate.url().endsWith('/reactions'),
    ),
    page.getByRole('button', { name: 'react haha' }).click(),
  ]);
  expect(response.status(), await response.text()).toBe(204);

  const messages = await history(api, conversationId);
  const message = messages.find((candidate) => candidate.body === body);
  expect(message?.reactions).toEqual([{ code: 'haha', count: 1, mine: true }]);

  await page.context().close();
});
