import { execFileSync } from 'node:child_process';
import { expect } from '@playwright/test';
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test';
import { apiFor, conversationList, showPasswordForm, PASSWORD } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';
import { register } from './sweep-support';
import type { Fresh } from './sweep-support';

/**
 * Shared setup for the QA bug-sheet specs (`bug-NNN-*.spec.ts`, one title tag per
 * bug: `[BUG-004] …`, so `--grep BUG-004` runs one).
 *
 * These specs encode the **expected** behaviour from the bug sheet, so each one
 * FAILS while its bug exists and passes once the fix lands. They are not in the
 * default `pnpm test:e2e` run (they live under `qa/`, see `playwright.config.ts`):
 *
 *   E2E_QA=1 pnpm exec playwright test tests/e2e/qa/bug- --grep BUG-
 *
 * ### Why the setup befriends people through the API
 *
 * BUG-001 says a direct conversation requires an accepted friendship. A spec about
 * something else (retract, delete, typing …) must not break the day that rule
 * lands, so every spec that needs a 1-1 makes the two users friends first. That is
 * valid both before and after the fix.
 */

/** A short unique suffix for message bodies. */
export const runLabel = (): string => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export const nameOf = (email: string): string => email.split('@')[0]!;

export interface Person extends Fresh {
  readonly api: Api;
}

/** A fresh account with an API client for its token. */
export async function person(request: APIRequestContext, tag: string): Promise<Person> {
  const u = await register(request, tag);
  return { ...u, api: apiFor(request, u.token) };
}

/** `from` asks, `to` accepts — both through the API the UI itself calls. */
export async function befriend(from: Person, to: Person): Promise<void> {
  const sent = (await from.api.post('/friend-requests', { userId: to.id })) as { id: string };
  await to.api.post(`/friend-requests/${sent.id}/accept`, {});
}

/** The id of the direct conversation between two people who are already friends. */
export async function directOf(from: Person, to: Person): Promise<string> {
  const c = (await from.api.post('/conversations', { kind: 'direct', userId: to.id })) as { id: string };
  return c.id;
}

export async function sendText(api: Api, conversationId: string, body: string): Promise<{ id: string }> {
  return (await api.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body,
    clientMsgId: crypto.randomUUID(),
  })) as { id: string };
}

/** A signed-in page in a context of its own — two of these are two browsers (two devices, if it is the same user). */
export async function openAs(
  browser: Browser,
  email: string,
  contextOptions: Parameters<Browser['newContext']>[0] = {},
): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  await page.goto('/');
  await showPasswordForm(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(conversationList(page)).toBeVisible();
  return { page, context };
}

/**
 * ### The analytics database
 *
 * `analytics.*` lives in its own Postgres since D-129 (local: `neon-analytics`, reached
 * through the pooler on 54439) — not in the Supabase database `groups-support#sql` talks
 * to, so the older seeding helpers (`seedMyActivityRow`, `seedDay`) no longer reach it.
 * The local stack has no analytics consumer (ENV-2), so a figure only moves when a row is
 * written here. Local only: the host must be the literal 127.0.0.1.
 */
const ANALYTICS_URL =
  process.env['ANALYTICS_DATABASE_URL'] ?? 'postgresql://analytics_owner:local@127.0.0.1:54439/analytics';

export function analyticsSql(query: string): string {
  if (!/^postgres(ql)?:\/\/[^/?]*@127\.0\.0\.1[:/]/.test(ANALYTICS_URL) || /[?&]host/.test(ANALYTICS_URL)) {
    throw new Error('bug specs: refusing to write analytics rows to a database that is not on 127.0.0.1');
  }
  return execFileSync('psql', [ANALYTICS_URL, '-At', '-c', query], { encoding: 'utf8' }).trim();
}

/**
 * Sign in to the admin app (http://localhost:5174, `ADMIN_BASE_URL` overrides). Its first
 * screen is the same two-choice landing as the web (D-155), which `r13-admin-support`'s
 * older `adminSignIn` does not know about.
 */
export const ADMIN_URL = process.env['ADMIN_BASE_URL'] ?? 'http://localhost:5174';

export async function adminSignInPassword(page: Page, email: string): Promise<void> {
  await page.goto(ADMIN_URL);
  const choose = page.getByRole('button', { name: 'Sign in with email and password' });
  const password = page.getByLabel('Password');
  await expect(choose.or(password)).toBeVisible({ timeout: 15_000 });
  if (await choose.isVisible()) await choose.click();
  await page.getByLabel('Email').fill(email);
  await password.fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

export const mainOf = (page: Page) => page.getByRole('main');
