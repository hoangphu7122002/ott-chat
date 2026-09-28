import { expect } from '@playwright/test';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { PASSWORD, runId, apiFor } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';

/** qa-sweep helpers: every test registers its own fresh users so nothing asserts on seed state. */

export const SUPABASE = 'http://127.0.0.1:54321';
export const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

export interface Fresh {
  email: string;
  token: string;
  id: string;
}

export async function register(request: APIRequestContext, tag = 'u'): Promise<Fresh> {
  const email = `qasweep-${tag}-${runId()}@example.com`;
  const r = await request.post(`${SUPABASE}/auth/v1/signup`, {
    headers: { apikey: ANON, 'content-type': 'application/json' },
    data: { email, password: PASSWORD },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const body = (await r.json()) as { access_token: string; user: { id: string } };
  return { email, token: body.access_token, id: body.user.id };
}

/** Console + page errors, collected per page. */
export function watchConsole(page: Page, sink: string[]): void {
  page.on('console', (m) => {
    if (m.type() === 'error') sink.push(`[console] ${m.text()}`);
  });
  page.on('pageerror', (e) => sink.push(`[pageerror] ${e.message}`));
}

export async function signInAs(browser: Browser, email: string, sink: string[]): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  watchConsole(page, sink);
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  return page;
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
