import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { AN, PASSWORD, apiFor, groupWith, history, runId, tokenOf } from './support/fixtures';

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
 * Sign-in, local to this file rather than `support/fixtures.ts`'s `signIn`.
 *
 * That helper waits for a `Sign out` button in the app shell, and the redesign
 * has moved Sign out behind the Profile entry (`ShellLayout.tsx`) — so it no
 * longer resolves and every test built on it fails before it starts. Fixing
 * the shared fixture is not this task's to do (T9's scope is the reaction
 * contract), and quietly editing a file four other specs depend on is the
 * mistake `.uiteam/README.md` rule 1 is about. Flagged on the board instead.
 *
 * What this waits for is the redesigned shell's own landmark: the conversation
 * list only mounts once `AuthContext` has a signed-in user, same as before.
 */
async function signedIn(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await page.getByLabel('Email').fill(AN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('complementary', { name: 'Conversations' })).toBeVisible();
  return page;
}

test('a reaction tapped in the browser reaches the database and is still there after a reload', async ({
  browser,
}) => {
  const page = await signedIn(browser);
  const api = apiFor(page.request, await tokenOf(page));
  const id = runId();

  const conversationId = await groupWith(api, `t9 reactions ${id}`, ['binh']);
  const body = `reaction target ${id}`;

  await test.step('send a message through the UI', async () => {
    await page.goto(`/c/${conversationId}`);
    await page.getByPlaceholder('Message').fill(body);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByText(body)).toBeVisible();
    // Confirmed by the server, not merely optimistic — a message with no real
    // id cannot be reacted to, and `MessageFooter` refuses to try.
    await expect(page.getByText('Sending…')).toHaveCount(0);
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
    await expect(page.getByText(body)).toBeVisible();
    // The reverting pill of the old defect was gone well inside 100ms. A pill
    // that is still here after a full reload is one the database holds.
    await expect(page.getByRole('button', { name: REACTION_PILL })).toBeVisible();
  });

  await page.context().close();
});

/**
 * The second half of the same defect. The picker has always offered `haha`,
 * which is not in the chat domain's vocabulary (`heart | like | laugh | wow |
 * sad | angry`, `domain/reaction-code.ts`) — so even with the field name fixed,
 * that one button would have gone on failing, with a *different* 400 nobody
 * would have looked for. `chatService.real.ts` translates it to `laugh` on the
 * way out; this is what says so through the real wire.
 */
test('the picker’s legacy `haha` is carried to the domain’s `laugh`, not refused', async ({ browser }) => {
  const page = await signedIn(browser);
  const api = apiFor(page.request, await tokenOf(page));
  const id = runId();

  const conversationId = await groupWith(api, `t9 haha ${id}`, ['binh']);
  const body = `haha target ${id}`;

  await page.goto(`/c/${conversationId}`);
  await page.getByPlaceholder('Message').fill(body);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText(body)).toBeVisible();
  await expect(page.getByText('Sending…')).toHaveCount(0);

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
  expect(message?.reactions).toEqual([{ code: 'laugh', count: 1, mine: true }]);

  await page.context().close();
});
