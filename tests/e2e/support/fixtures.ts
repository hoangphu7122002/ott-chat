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

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  // The shell only renders once AuthContext has a signed-in user (App.tsx).
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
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
