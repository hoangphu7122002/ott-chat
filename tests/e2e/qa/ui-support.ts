import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { conversationRows, thread } from '@e2e/support/fixtures';

/**
 * What a message looks like in the DOM, after the redesign — one place (T24).
 *
 * ### Why this file exists
 *
 * Every `react-*` and several `sweep-*` specs carried their own copy of
 *
 * ```ts
 * const bubble = (page, text) => page.locator('div.max-w-xs', { hasText: text }).last();
 * const chips  = (page, text) => bubble(page, text).locator('span.rounded-full');
 * ```
 *
 * Neither selector survives a restyle, and neither did: `max-w-xs` became
 * `max-w-[min(75%,var(--spacing-bubble-max))]` and the reaction chips became
 * `<button>`s with accessible names. Seven files then failed with "element(s)
 * not found", which reads like a broken feature and is not one. A Tailwind
 * class is a styling decision; this file replaces those with structure and
 * roles, and holds them once so the next restyle costs one edit.
 *
 * ### What `bubble` is anchored to
 *
 * The message body is a `<p>` inside the bubble container, and the container
 * is that `<p>`'s parent — it holds the attachment, the body, the meta line
 * and `MessageFooter` (the reaction pills and the picker). So: find the body
 * paragraph inside the thread **landmark**, then take its parent. No class, no
 * test id, and scoped to the thread pane so the list-pane preview beside it
 * can never match (T11, reason 3).
 */

/**
 * A conversation **row** in the list pane, by the name it shows (T30).
 *
 * `page.getByText(groupName)` was the locator in every `offline-*` spec, and it
 * means two different elements once a conversation is open: the row in the list
 * pane, and the `<h1>` in the thread header, which carries the same title. On
 * `/` it happens to resolve to one element; the moment a spec clicks into the
 * conversation it is a strict-mode violation, and `toHaveCount(0)` — "the group
 * is gone from the list" — silently starts asking about both panes at once.
 *
 * `conversationRows` is `nav[aria-label="Conversations"] a`: the rows and
 * nothing else in the pane, so the pane's own *New message* link cannot match
 * either (EVAL D4/D5). Substring, because a row also renders the preview line
 * and the timestamp around the name.
 */
export const conversationNamed = (page: Page, name: string) =>
  conversationRows(page).filter({ hasText: name });

/** The bubble whose body contains `body`. Substring, like the old helper. */
export function bubble(page: Page, body: string) {
  return thread(page).locator('p').filter({ hasText: body }).last().locator('xpath=..');
}

/**
 * The reaction **pills** on a bubble — what the old `span.rounded-full` chips
 * became. `MessageFooter` names each one `"<code> <count>[, your reaction]"`,
 * which is the summary a reader actually hears, so the name is the assertion.
 *
 * Note this is a genuine behaviour change and not only a rename: the old shell
 * rendered all six emoji under every message whether or not anyone had
 * reacted, which is the brief's loudest complaint. A pill now exists only when
 * a reaction does, so `toHaveCount(0)` on a fresh message is still the right
 * assertion and `toHaveCount(1)` after a tap still means one reaction.
 */
export function chipsOf(page: Page, body: string) {
  return bubble(page, body).getByRole('button', {
    name: /^(like|heart|haha|wow|sad|angry) \d+(, your reaction)?$/,
  });
}

/**
 * Tap a reaction on a message.
 *
 * Two steps now. The six emoji were an always-on row under every bubble; they
 * are now behind an **Add reaction** trigger (hover on a pointer, long-press on
 * a touch screen), which is the whole point of the redesign's reaction work.
 * The picker buttons kept their accessible names — `react heart` — so only the
 * opening step is new.
 */
export async function react(page: Page, body: string, code: string): Promise<void> {
  const target = bubble(page, body);
  await target.getByRole('button', { name: 'Add reaction' }).click();
  await target.getByRole('button', { name: `react ${code}`, exact: true }).click();
}

/** `Retract`, which lives in the same popover as the picker (T23 moved it there). */
export async function retract(page: Page, body: string): Promise<void> {
  const target = bubble(page, body);
  await target.getByRole('button', { name: 'Add reaction' }).click();
  await target.getByRole('button', { name: 'retract message' }).click();
}

/** Open a conversation and wait for the composer, i.e. the thread is usable. */
export async function openConversation(page: Page, conversationId: string): Promise<void> {
  await page.goto(`/c/${conversationId}`);
  await expect(page.getByPlaceholder('Message')).toBeVisible();
}

/**
 * Send through the composer and wait until the send has landed.
 *
 * The old wait was for `#\d+` under the bubble — `message.seq`, an internal
 * ordering number the redesign removed from the DOM on purpose (the brief:
 * "where a real messenger puts a timestamp, this puts a database column").
 * A spec waiting for it was waiting for a defect, so the assertion is rewritten
 * rather than repaired: a send has landed when the bubble is on screen and its
 * optimistic `Sending…` meta has cleared. That is the same event, named by
 * what it means.
 */
export async function sendViaUi(page: Page, text: string): Promise<void> {
  await page.getByPlaceholder('Message').fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
  const sent = bubble(page, text);
  await expect(sent).toBeVisible({ timeout: 15000 });
  await expect(sent.getByText('Sending…')).toHaveCount(0, { timeout: 15000 });
}

/**
 * The thread's scrolling element. `div.overflow-y-auto` was the old one; T1
 * moved the overflow into the `scroll-pane` utility and put the id on the
 * pane, and `ConversationPage` still carries `data-testid="thread-scroll"` for
 * exactly this — a scroll container has no role to ask for, so a test id is
 * the honest selector here rather than a class that means "how it looks".
 */
export const threadScroll = (page: Page) => page.getByTestId('thread-scroll');

/**
 * The text on screen inside the shell.
 *
 * Fourteen call sites read `page.locator('main').innerText()`. The redesign's
 * shell had **no `<main>` at all** — `ShellLayout` rendered `nav[aria-label=Main]`,
 * `aside[aria-label=Conversations]` and `section[aria-label=Conversation]`, and
 * the only `<main>` left in the app was on the signed-out sign-in page. So every
 * one of those calls waited 30s for an element that does not exist, and the
 * tests timed out reading the screen rather than failing an assertion. T24
 * reported it as EVAL D18 rather than fixing it (`clients/web` was out of its
 * scope) and put `body` here instead.
 *
 * **T21 has since added the landmark**: `<main id="main-content">` wraps the
 * thread on a chat route and the whole column on `/contacts`, `/profile` and
 * `/statistics`, with a skip link pointing at it. This still reads `body`, on
 * purpose and not by omission: below 768px on `/` the thread pane — and so the
 * `<main>` — is `display:none`, because that width shows one pane at a time and
 * the pane on screen is the list. `body` is a superset of `main` for every one
 * of these call sites ("does the screen contain X", "does it not contain the
 * raw email"), and it is the only one of the two that answers at every width.
 */
export async function screenText(page: Page): Promise<string> {
  return page.locator('body').innerText();
}

/** Every message body currently rendered in the thread, top to bottom. */
export async function bodiesInThread(page: Page): Promise<string[]> {
  return threadScroll(page).locator('p.whitespace-pre-wrap').allInnerTexts();
}

/* ───────────────────────────────────────────────────────────────────────────
 * What the local stack cannot do, named once (T24)
 *
 * Three groups of specs in this suite assert on infrastructure that
 * `make dev-up` does not start. That is written down in the repo — ADR-004
 * ("not everything in the stack runs locally by itself — Lambda, API Gateway
 * WebSocket, SNS, SQS, DynamoDB, S3") and `docs/architecture.md`'s coverage
 * table, which marks *WebSocket end-to-end* as ❌ locally, provable only by
 * `scripts/smoke-realtime.sh` against a deployed stack.
 *
 * Those specs are not wrong and they are not stale. They are simply not
 * answerable here, and a failing test that can never pass locally teaches the
 * next person to ignore the suite. So each one is skipped **with a reason that
 * names the missing piece**, and each is opt-in through an environment
 * variable so the same file proves the same thing where the piece exists.
 *
 * Nothing is deleted and no assertion is weakened.
 * ─────────────────────────────────────────────────────────────────────────── */

/**
 * Live WebSocket push. The client opens `ws://<origin>/ws`, `vite.config.ts`
 * proxies `/api` and nothing else, and the dev server is HTTP-only — the
 * socket handler is `services/chat/internal/entrypoints/ws`, an API Gateway
 * WebSocket Lambda. So the browser's socket resolves to Vite's own HMR
 * endpoint and no chat frame ever arrives. Measured, not assumed:
 * `react-10.spec.ts` logs the frames and sees only Vite's `{"type":"connected"}`.
 *
 * Set `E2E_LIVE_PUSH=1` when running against a stack that has it.
 */
export const LIVE_PUSH = process.env.E2E_LIVE_PUSH === '1';

/**
 * Media. `tools/dev-server/main.ts`'s `loadMediaDeps` needs four `MEDIA_*`
 * variables that `make env-local` does not write, so both media routes answer
 * 404 locally — `scripts/seed-ui-demo.sh` says the same thing and defaults its
 * attachments off for it. Set `E2E_MEDIA=1` where they are configured.
 */
export const MEDIA = process.env.E2E_MEDIA === '1';

/**
 * The asynchronous moderation consumer (SNS → SQS → Lambda), which is what
 * turns a tier-2 term into a retraction some seconds after the send. None of
 * those three run locally. Set `E2E_ASYNC_CONSUMER=1` where they do.
 */
export const ASYNC_CONSUMER = process.env.E2E_ASYNC_CONSUMER === '1';

/**
 * Whether the **statistics screen** is drawing real numbers.
 *
 * `scripts/write-local-env.sh` writes `VITE_USE_MOCK_ANALYTICS=true` into
 * `clients/web/.env.local`, with a comment saying the `/analytics/*` routes
 * "still answer 501". They do not any more — `GET /analytics/top-groups`
 * answers real, correctly ranked data, verified by the very test that trips
 * over this. So the six charts on `/statistics` render
 * `analyticsService.mock.ts`'s invented figures ("Study group 50", "Alice 30",
 * "Course project 10") on every local run, and no assertion about what that
 * screen *shows* can mean anything until the flag is flipped.
 *
 * That is a defect in the repo's dev wiring, not in this suite, and it is out
 * of this task's file scope — reported, not fixed. Set `E2E_REAL_ANALYTICS=1`
 * once `VITE_USE_MOCK_ANALYTICS=false`.
 */
export const REAL_ANALYTICS = process.env.E2E_REAL_ANALYTICS === '1';
