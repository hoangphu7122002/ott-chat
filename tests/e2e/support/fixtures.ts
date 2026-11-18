import { expect } from '@playwright/test';
import type { APIRequestContext, Browser, Page } from '@playwright/test';

/**
 * Shared setup for the evaluator suite.
 *
 * ### Why every test builds its own world
 *
 * The first version of the reaction test clicked whichever ❤️ button it found
 * on whichever conversation loaded first. It reported that a recipient saw a
 * reaction *before* reloading and stopped seeing it *after* — a result that
 * says nothing, because the two browsers were in different conversations and
 * the tap had toggled a reaction a previous run left behind.
 *
 * So: every test creates its own group, with its own members and its own
 * messages, keyed by a `runId`. Nothing here asserts against state it did not
 * create, and two runs never collide — the same discipline `D-90` applies to
 * integration tests, which this layer had been exempting itself from.
 *
 * Steps with a screen go through the UI. Steps without one (creating a group,
 * adding a member) go through the same `/api/v1` surface the UI itself calls,
 * with the token the real sign-in produced — named rather than routed around.
 */

export const PASSWORD = 'correct-horse-8';
export const AN = 'an@example.com';
export const BINH = 'binh@example.com';

export const runId = (): string => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * ### The two landmarks this suite waits on, and why they are landmarks
 *
 * A selector is a contract with the UI. `Sign out` was not one: it was a label
 * that happened to be in the primary nav, and the redesign moved it behind the
 * Profile entry because at 390px it collided with the nav (T1). Every spec
 * built on this fixture then hung before its first assertion, `@smoke`
 * included — the browser gate was red for the whole redesign.
 *
 * So the suite waits on **landmark role + accessible name**, never on a label,
 * a class or a test id:
 *
 * - `complementary` / "Conversations" — the shell's `<aside>`, the list pane.
 *   The shell renders it only once `AuthContext` has a signed-in user, which is
 *   exactly the thing "signed in" means, and T1's layout contract makes it a
 *   pane rather than a route component: it is mounted on `/` *and* on `/c/:id`,
 *   and it does not unmount when a conversation opens. It is on screen at 390,
 *   768 and 1440 — below 768 it is the whole screen, above it is the left
 *   column — so one wait covers every width.
 * - `region` / "Conversation" — the shell's `<section>`, the thread pane, where
 *   `<Outlet/>` goes. Same width story on `/c/:id`.
 *
 * Both names are set by `ShellLayout.tsx` and written down in T1's contract, so
 * they belong to the shell rather than to whatever is rendered inside it. The
 * next redesign can restyle the list, rename a button or move the nav again
 * without touching either.
 *
 * `ConversationListPage` also has a `<nav aria-label="Conversations">` inside
 * the aside; the role is what tells the two apart, which is a second reason to
 * ask for a role rather than for a name alone.
 */

/** The list pane — present on every chat route at every width once signed in. */
export const conversationList = (page: Page) => page.getByRole('complementary', { name: 'Conversations' });

/**
 * The conversation **rows**, and nothing else in the pane.
 *
 * `conversationList(page).getByRole('link').first()` used to be the row, and
 * stopped being it the moment the pane grew a header with a *New message* link
 * in it (EVAL D4/D5). The `<nav aria-label="Conversations">` is the list
 * itself, so a control in the chrome above it can never be mistaken for a
 * conversation again.
 */
export const conversationRows = (page: Page) =>
  page.getByRole('navigation', { name: 'Conversations' }).getByRole('link');

/**
 * The thread pane. Scope message assertions to this: since T1 the list pane
 * stays beside the thread at >=768px and shows a last-message preview, so a
 * bare `getByText(body)` matches the preview *and* the bubble and fails strict
 * mode. That is not a flake — it is the assertion no longer saying where it
 * means.
 */
export const thread = (page: Page) => page.getByRole('region', { name: 'Conversation' });

/**
 * One message bubble, by its body. Use this rather than `getByText` for a
 * message — a message body is now on screen up to three times, and each
 * duplicate is a strict-mode failure that reads like a missing element:
 *
 * 1. the **list preview** in the pane beside the thread (>=768px). `thread()`
 *    excludes it. Note the preview is bare for a message you received and
 *    `You: …`-prefixed for one you sent, so exactness alone would not.
 * 2. the **thread header**, which carries the conversation title — inside the
 *    same landmark. A test whose group name and message body share a word (an
 *    easy thing to write, since both are keyed by the same `runId`) matches it
 *    on a substring. `exact` excludes it.
 * 3. the bubble itself, which is the one every assertion means.
 *
 * Both guards live here so no spec has to remember either. A role and a
 * landmark, not a class or a test id: `thread-scroll` would work today and is
 * `ConversationPage`'s private business, which is the kind of selector T11
 * exists because of.
 */
export const messageIn = (page: Page, body: string) => thread(page).getByText(body, { exact: true });

/**
 * ### The first screen offers two choices, and these accounts have passwords
 *
 * The landing is **Continue with Google** and **Sign in with email and password**
 * (D-155). The demo and e2e accounts have passwords and no inbox, so every spec
 * reaches the form it fills through the second one. The emailed code is a link
 * inside the password screen; it is covered by `email-first-signin.spec.ts`,
 * which reads the code from the local Supabase's Inbucket. Google cannot be driven
 * here (it needs a real Google account) and is checked by hand.
 */

/** The landing's password choice — also what marks "the sign-in page is up". */
export const usePasswordLink = (page: Page) =>
  page.getByRole('button', { name: 'Sign in with email and password' });

/**
 * Makes the password form the one on screen: clicks `Sign in with email and
 * password` when the landing is showing, and does nothing when the password form
 * already is. Safe to call twice.
 */
export async function showPasswordForm(page: Page): Promise<void> {
  const password = page.getByLabel('Password');
  await expect(usePasswordLink(page).or(password)).toBeVisible();
  if (await usePasswordLink(page).isVisible()) await usePasswordLink(page).click();
  await expect(password).toBeVisible();
}

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto('/');
  await showPasswordForm(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  // Signed in *and* ready: the shell only renders its panes once AuthContext
  // has a user (App.tsx), so the list pane's landmark is the readiness signal.
  // Not `Sign out` — see above.
  await expect(conversationList(page)).toBeVisible();
}

/** A signed-in page in its own browser context — two of these are two independent users. */
export async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, email);
  return page;
}

/** `ott.auth.token` (D-97) — the same token `httpClient` attaches to every call this page makes. */
export async function tokenOf(page: Page): Promise<string> {
  const token = await page.evaluate(() => window.localStorage.getItem('ott.auth.token'));
  if (token === null) throw new Error('expected an access token in localStorage after sign-in');
  return token;
}

export interface Api {
  get(path: string): Promise<unknown>;
  post(path: string, data: unknown): Promise<unknown>;
  put(path: string, data: unknown): Promise<unknown>;
  del(path: string): Promise<number>;
  /** The raw status, for a test asserting a rejection rather than a result. */
  status(method: 'post' | 'put' | 'delete', path: string, data?: unknown): Promise<number>;
}

export function apiFor(request: APIRequestContext, token: string): Api {
  const headers = { Authorization: `Bearer ${token}` };
  const ok = async (response: { ok(): boolean; text(): Promise<string>; json(): Promise<unknown> }) => {
    expect(response.ok(), await response.text()).toBeTruthy();
    const body = await response.text();
    return body.length === 0 ? undefined : (JSON.parse(body) as unknown);
  };
  return {
    get: async (path) => ok(await request.get(`/api/v1${path}`, { headers })),
    post: async (path, data) => ok(await request.post(`/api/v1${path}`, { headers, data })),
    put: async (path, data) => ok(await request.put(`/api/v1${path}`, { headers, data })),
    del: async (path) => (await request.delete(`/api/v1${path}`, { headers })).status(),
    status: async (method, path, data) => {
      const response =
        method === 'delete'
          ? await request.delete(`/api/v1${path}`, { headers })
          : method === 'put'
            ? await request.put(`/api/v1${path}`, { headers, data })
            : await request.post(`/api/v1${path}`, { headers, data });
      return response.status();
    },
  };
}

export interface ConversationDto {
  readonly id: string;
}
export interface UserDto {
  readonly id: string;
  readonly displayName: string;
}
export interface MessageDto {
  readonly id: string;
  readonly body: string;
  readonly seq: number;
  readonly reactions?: readonly { code: string; count: number; mine: boolean }[];
  readonly retractedAt?: string;
}

/** The id of a user matching `query`, through the same search the UI uses (FR-1.5). */
export async function findUser(api: Api, query: string): Promise<UserDto> {
  const results = (await api.get(`/users?q=${query}`)) as UserDto[];
  const match = results[0];
  if (match === undefined) throw new Error(`no user matched "${query}" — is supabase/seed.sql loaded?`);
  return match;
}

/** A group owned by this token's user, with `memberQueries` added. Returns its id. */
export async function groupWith(api: Api, name: string, memberQueries: readonly string[]): Promise<string> {
  const conversation = (await api.post('/conversations', {
    kind: 'group',
    name,
    memberIds: [],
  })) as ConversationDto;

  for (const query of memberQueries) {
    const member = await findUser(api, query);
    await api.post(`/conversations/${conversation.id}/members`, { userId: member.id });
  }
  return conversation.id;
}

export async function history(api: Api, conversationId: string): Promise<MessageDto[]> {
  const page = (await api.get(`/conversations/${conversationId}/messages?limit=50`)) as {
    items: MessageDto[];
  };
  return page.items;
}
