import { expect } from '@playwright/test';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { PASSWORD, runId, apiFor, conversationList, showPasswordForm } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';
import { sql } from './groups-support';

/** qa-sweep helpers: every test registers its own fresh users so nothing asserts on seed state. */

export const SUPABASE = 'http://127.0.0.1:54321';
export const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

export interface Fresh {
  email: string;
  token: string;
  id: string;
}

/**
 * ### Why a signup also writes a profile row here (T24)
 *
 * `identity.profiles` is written by the `on_auth_user_created` trigger on
 * `auth.users`, inside the signup transaction — the migration says so, and it
 * is the reason Cognito was ruled out (D-36): an account can never exist
 * without a profile *because both tables are in the same database*.
 *
 * On this worktree they are not. The local Supabase auth stack at :54321 is
 * bound to the shared `postgres` database, and this branch's API reads
 * `ott_ui_redesign`, a `db-branch` copy. A signup therefore lands in
 * `postgres.auth.users`, the trigger fires against `postgres.identity.profiles`,
 * and the database the API actually reads never hears about the new user. The
 * JWT still works — it is verified against a secret, not a table — so the user
 * can send and read messages, but `GET /api/v1/me` answers 404, `/profile`
 * shows its error state instead of the form, and everyone else sees them as
 * "Unknown user".
 *
 * That is an environment split, not a defect: on a machine where the API reads
 * `postgres` the trigger does all of this by itself. So this mirrors the
 * trigger — the same three columns, the same display-name fallback — into the
 * database the API is using, and the suite becomes runnable on a branch
 * database instead of eleven tests failing for a reason that has nothing to do
 * with what they assert. `on conflict do nothing` makes it a no-op on a
 * machine where the trigger already ran.
 */
export function mirrorProfileRow(id: string, email: string): void {
  // GoTrue lower-cases the address before it inserts into `auth.users`, so the
  // trigger's `new.email` — and therefore the display name it derives — is
  // lower case. Mirroring the address as typed would give a user a name the
  // real path never produces, and a test that searches for them by name would
  // miss by one capital letter.
  const address = email.toLowerCase();
  const localPart = address.split('@')[0] ?? address;
  sql(
    `insert into identity.profiles (id, email, display_name) values ` +
      `('${id}', '${address}', '${localPart}') on conflict (id) do nothing`,
  );
}

/**
 * The same mirror for a user who registered **through the UI**, where the test
 * never sees the id. It is in the access token the page just stored: `sub` and
 * `email` are the two claims `identity` itself reads. See `mirrorProfileRow`
 * for why any of this is needed on a branch database.
 */
export async function mirrorProfileForPage(page: Page): Promise<void> {
  const token = await page.evaluate(() => window.localStorage.getItem('ott.auth.token'));
  if (token === null) throw new Error('expected an access token in localStorage after registering');
  const payload = token.split('.')[1];
  if (payload === undefined) throw new Error('access token is not a JWT');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
    sub: string;
    email: string;
  };
  mirrorProfileRow(claims.sub, claims.email);
}

export async function register(request: APIRequestContext, tag = 'u'): Promise<Fresh> {
  const email = `qasweep-${tag}-${runId()}@example.com`;
  const r = await request.post(`${SUPABASE}/auth/v1/signup`, {
    headers: { apikey: ANON, 'content-type': 'application/json' },
    data: { email, password: PASSWORD },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const body = (await r.json()) as { access_token: string; user: { id: string } };
  mirrorProfileRow(body.user.id, email);
  return { email, token: body.access_token, id: body.user.id };
}

/** Console + page errors, collected per page. */
export function watchConsole(page: Page, sink: string[]): void {
  page.on('console', (m) => {
    if (m.type() === 'error') sink.push(`[console] ${m.text()}`);
  });
  page.on('pageerror', (e) => sink.push(`[pageerror] ${e.message}`));
}

/**
 * ### The readiness signal is a landmark, not a button (T24, after T11)
 *
 * This waited on `getByRole('button', { name: 'Sign out' })`, and every spec
 * that goes through it hung here before its first assertion once the redesign
 * moved that button out of the primary nav and behind the Profile entry — at
 * 390px it collided with the nav, which is why it moved.
 *
 * `complementary` / "Conversations" is the shell's `<aside>`. The shell
 * renders its panes only once `AuthContext` has a signed-in user, so the
 * landmark carries exactly the guarantee `Sign out` used to — taken from the
 * frame rather than from a control inside it, and **width-independent**, which
 * is the property `Sign out` lost. `tests/e2e/support/fixtures.ts` waits on
 * the same thing and writes out the full reasoning; this file deliberately
 * reuses that locator rather than restating it, because a helper duplicated
 * into the file that uses it is a selector written twice (F-16).
 */
export async function signInAs(browser: Browser, email: string, sink: string[]): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  watchConsole(page, sink);
  await page.goto('/');
  await showPasswordForm(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(conversationList(page)).toBeVisible();
  return page;
}

/** The Sign out control, which exists only on `/profile` — see `signOut`. */
export const signOutButton = (page: Page) => page.getByRole('button', { name: 'Sign out' });

/**
 * Signing out is two steps now. `Sign out` is no longer in the primary nav at
 * any width; it lives in the shell's header on `/profile` only, reached by the
 * icon rail at >=768px and the bottom tab bar below it. Navigating there
 * directly is deliberate: it is the same URL both controls resolve to, and it
 * keeps a spec about *signing out* from also being a spec about which of the
 * two navigations the viewport got.
 */
export async function signOut(page: Page): Promise<void> {
  await page.goto('/profile');
  await signOutButton(page).click();
}

export async function direct(api: Api, otherUserId: string): Promise<string> {
  const c = (await api.post('/conversations', { kind: 'direct', userId: otherUserId })) as { id: string };
  return c.id;
}

export async function send(
  api: Api,
  conversationId: string,
  body: string,
): Promise<{ id: string; seq: number }> {
  return (await api.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string; seq: number };
}

export { apiFor, runId, PASSWORD };
