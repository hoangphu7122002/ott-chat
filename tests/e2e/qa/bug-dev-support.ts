import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import {
  AN,
  BINH,
  apiFor,
  conversationList,
  showPasswordForm,
  PASSWORD,
  tokenOf,
} from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';

/**
 * Running the bug-sheet specs against the DEPLOYED dev stack, with the three seed accounts only.
 *
 *   E2E_QA=1 E2E_DEV=1 PLAYWRIGHT_BASE_URL=https://chat.phufamily.com \
 *     pnpm exec playwright test tests/e2e/qa/bug-dev- --workers=1
 *
 * Rules this file enforces, because dev is a shared database:
 *
 * - **No sign-ups.** Only `an@`, `binh@`, `chi@example.com`, signed in through the real password
 *   form (which calls the token API); no secrets are read or printed.
 * - **Every mutation is logged** (`DEV_QA_LOG`, default `dev-qa-mutations.log` in the cwd): who, which
 *   call, which path. Specs undo what they change (unblock, re-friend, retract only their own message).
 * - **Env-gated**: without `E2E_DEV=1` every dev spec skips, so it can never run against local by accident.
 */

export const DEV = process.env['E2E_DEV'] === '1';
export const CHI = 'chi@example.com';
export { AN, BINH };

const LOG = process.env['DEV_QA_LOG'] ?? 'dev-qa-mutations.log';

export function logMutation(who: string, what: string): void {
  mkdirSync(dirname(LOG), { recursive: true });
  appendFileSync(LOG, `${new Date().toISOString()} ${who} ${what}\n`);
}

/** An `Api` whose every write is appended to the mutation log. Reads are not. */
export function loggedApi(who: string, base: Api): Api {
  return {
    get: base.get,
    post: async (path, data) => {
      logMutation(who, `POST ${path}`);
      return base.post(path, data);
    },
    put: async (path, data) => {
      logMutation(who, `PUT ${path}`);
      return base.put(path, data);
    },
    del: async (path) => {
      logMutation(who, `DELETE ${path}`);
      return base.del(path);
    },
    status: async (method, path, data) => {
      logMutation(who, `${method.toUpperCase()} ${path} (status probe)`);
      return base.status(method, path, data);
    },
  };
}

export interface Dev {
  readonly email: string;
  readonly who: string;
  readonly page: Page;
  readonly context: BrowserContext;
  readonly api: Api;
  readonly id: string;
}

/** Signs a seed account in through the password form, in a context of its own. */
export async function devSignIn(
  browser: Browser,
  email: string,
  contextOptions: Parameters<Browser['newContext']>[0] = {},
): Promise<Dev> {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  await page.goto('/');
  await showPasswordForm(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(conversationList(page)).toBeVisible({ timeout: 30_000 });
  const who = email.split('@')[0]!;
  const raw = apiFor(page.request, await tokenOf(page));
  const me = (await raw.get('/me')) as { id: string };
  return { email, who, page, context, api: loggedApi(who, raw), id: me.id };
}

/** Skips the whole file unless this run is explicitly against dev. */
export function onlyOnDev(): void {
  test.skip(!DEV, 'dev-only spec: set E2E_DEV=1 and PLAYWRIGHT_BASE_URL (see bug-dev-support.ts)');
}

export const runTag = (): string => `qa-bug-${Date.now().toString(36)}`;
