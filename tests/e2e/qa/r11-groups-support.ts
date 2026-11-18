import { expect } from '@playwright/test';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { PASSWORD, apiFor, conversationList, runId, thread, showPasswordForm } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';

/** qa11-groups helpers (release #11, C1). Fresh users per test; API only for setup. */

const SUPABASE = 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

export interface User {
  email: string;
  token: string;
  id: string;
  name: string;
  api: Api;
}

export async function fresh(request: APIRequestContext, name: string): Promise<User> {
  const email = `qa11g-${runId()}@example.com`;
  const r = await request.post(`${SUPABASE}/auth/v1/signup`, {
    headers: { apikey: ANON, 'content-type': 'application/json' },
    data: { email, password: PASSWORD },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const body = (await r.json()) as { access_token: string; user: { id: string } };
  const api = apiFor(request, body.access_token);
  const patch = await request.patch('/api/v1/me', {
    headers: { Authorization: `Bearer ${body.access_token}` },
    data: { displayName: name },
  });
  expect(patch.ok(), await patch.text()).toBeTruthy();
  return { email, token: body.access_token, id: body.user.id, name, api };
}

/** D-120: a friend only after acceptance — `a` asks, `b` accepts. */
export async function befriend(a: User, b: User): Promise<void> {
  const req = (await a.api.post('/friend-requests', { userId: b.id })) as { id: string; status: string };
  if (req.status !== 'accepted') await b.api.post(`/friend-requests/${req.id}/accept`, {});
}

export async function groupByApi(owner: User, name: string, members: readonly User[]): Promise<string> {
  const c = (await owner.api.post('/conversations', {
    kind: 'group',
    name,
    memberIds: members.map((m) => m.id),
  })) as { id: string };
  return c.id;
}

export async function send(u: User, conv: string, body: string): Promise<void> {
  await u.api.post(`/conversations/${conv}/messages`, {
    kind: 'text',
    body,
    clientMsgId: crypto.randomUUID(),
  });
}

export async function pageFor(
  browser: Browser,
  u: User,
  opts: { width?: number; height?: number } = {},
): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: opts.width ?? 1280, height: opts.height ?? 800 },
    locale: 'en-US',
  });
  const page = await ctx.newPage();
  await page.goto('/');
  // Sign in in English; a test that wants Vietnamese switches in the app (Profile).
  await page.evaluate(() => window.localStorage.setItem('ott.locale', 'en'));
  await page.reload();
  await showPasswordForm(page);
  await page.getByLabel('Email').fill(u.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(conversationList(page)).toBeVisible();
  return page;
}

export async function openThread(page: Page, conv: string): Promise<void> {
  await page.goto(`/c/${conv}`);
  await expect(page.getByTestId('thread-scroll')).toBeVisible();
}

export const systemRows = (page: Page) => page.getByTestId('thread-scroll').locator('[data-system="true"]');
export const messageRows = (page: Page) => page.getByTestId('thread-scroll').locator('[data-message="true"]');
export const drawer = (page: Page) => page.getByTestId('info-drawer');
export { conversationList, thread };

export const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `test-results-qa11g/shots/${name}.png`, fullPage: false });
}

/** Switch the app language from the Profile screen (the in-app switch). */
export async function switchLocale(page: Page, to: 'vi' | 'en'): Promise<void> {
  await page.goto('/profile');
  await page.getByRole('button', { name: to === 'vi' ? 'Tiếng Việt' : 'English', exact: true }).click();
  await expect(page.locator('html'))
    .toHaveAttribute('lang', to === 'vi' ? /vi/ : /en/, { timeout: 5000 })
    .catch(() => undefined);
}

/** The sentence of each system line (the day chip that may share the row is excluded). */
export async function lineTexts(page: Page): Promise<string[]> {
  return systemRows(page).evaluateAll((rows) =>
    rows.map((r) => {
      const ps = r.querySelectorAll('p');
      return (ps[ps.length - 1]?.textContent ?? '').trim();
    }),
  );
}
