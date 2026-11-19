import { expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import {
  PASSWORD,
  runId,
  apiFor,
  conversationList,
  showPasswordForm,
  usePasswordLink,
} from '@e2e/support/fixtures';
import { mirrorProfileRow } from '@e2e/qa/sweep-support';

/** qa-privacy helpers. Every test registers its own users and data. */

const SUPABASE = 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

export interface World {
  email: string;
  token: string;
  id: string;
  /** strings that must never be visible/stored for anyone else */
  markers: string[];
  groupName: string;
  messageText: string;
  conversationId: string;
}

export async function register(
  request: APIRequestContext,
  tag: string,
): Promise<{ email: string; token: string; id: string }> {
  const email = `qapriv-${tag}-${runId()}@example.com`;
  const r = await request.post(`${SUPABASE}/auth/v1/signup`, {
    headers: { apikey: ANON, 'content-type': 'application/json' },
    data: { email, password: PASSWORD },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const body = (await r.json()) as { access_token: string; user: { id: string } };
  // On a branch database the `on_auth_user_created` trigger fires in
  // `postgres` while this API reads `ott_ui_redesign`, so a user registered
  // here has no `identity.profiles` row: `GET /me` 404s, `/profile` renders its
  // error state instead of the form, user search cannot find them, and every
  // other screen calls them "Unknown user". `sweep-support.ts` mirrors the
  // trigger for exactly this reason (T24) — reused, not restated (F-16).
  mirrorProfileRow(body.user.id, email);
  return { email, token: body.access_token, id: body.user.id };
}

/** A fresh user with one group and one message, all tagged with unique markers. */
export async function worldFor(request: APIRequestContext, tag: string): Promise<World> {
  const u = await register(request, tag);
  const api = apiFor(request, u.token);
  const rid = runId().replace(/[^a-z0-9]/gi, '');
  const groupName = `PRIVGRP${tag}${rid}`;
  const messageText = `PRIVMSG${tag}${rid} secret body`;
  const c = (await api.post('/conversations', { kind: 'group', name: groupName, memberIds: [] })) as {
    id: string;
  };
  await api.post(`/conversations/${c.id}/messages`, {
    kind: 'text',
    body: messageText,
    clientMsgId: crypto.randomUUID(),
  });
  return {
    ...u,
    groupName,
    messageText,
    conversationId: c.id,
    markers: [groupName, `PRIVMSG${tag}${rid}`, u.id, u.email.split('@')[0]!],
  };
}

/**
 * ### The readiness signal is a landmark, not a button (T30, after T24/T11)
 *
 * This waited on `getByRole('button', { name: 'Sign out' })`, and every test in
 * `privacy-*` hung here before its first assertion: the redesign moved that
 * button out of the primary nav and behind the Profile entry, so on `/` it does
 * not exist at any width (`ShellLayout.tsx` renders it only when the path
 * starts with `/profile`).
 *
 * `complementary` / "Conversations" is the shell's `<aside>`, which renders
 * only once `AuthContext` has a signed-in user — exactly the guarantee
 * `Sign out` used to carry, taken from the frame rather than from a control
 * inside it, and width-independent, which is the property `Sign out` lost.
 * `sweep-support.ts` waits on the same thing; both import it from
 * `tests/e2e/support/fixtures.ts` rather than restating it (F-16).
 */
export async function signInUi(page: Page, email: string, waitShell = true): Promise<void> {
  if (!page.url().startsWith('http')) await page.goto('/');
  await showPasswordForm(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  if (waitShell) await expect(conversationList(page)).toBeVisible();
}

/** The Sign out control, which exists only on `/profile` — see `signOutUi`. */
export const signOutButton = (page: Page) => page.getByRole('button', { name: 'Sign out' });

/**
 * Signing out is two steps now. `Sign out` is no longer in the primary nav at
 * any width; it lives in the shell's header on `/profile` only, reached by the
 * icon rail at >=768px and the bottom tab bar below it. Navigating there
 * directly is deliberate (T24 made the same choice in `sweep-support.ts`): it
 * is the same URL both controls resolve to, and it keeps a spec about
 * *signing out* from also being a spec about which navigation the viewport got.
 *
 * `page.goto` rather than a link click, because several callers sign out from
 * a route where the rail is hidden (inside a thread below 768px), and because
 * a full load is the harsher test of the sign-out wipe these specs measure.
 *
 * ### QA-6: The readiness signal is a unique field, not a label
 *
 * This used to wait on `getByLabel('Email')`, but both the sign-in form and the
 * profile's read-only email display have an "Email" label. Under load, the helper
 * would return while sign-out was still in flight, causing the storage checks to
 * run before the session-end cleanup (DB delete, token clear) had actually started.
 * Now it waits on the `Sign in with email and password` button, which exists only on
 * SignInPage's landing (before the email-first redesign: `getByLabel('Password')`), and
 * asserts the Sign out button is gone — it exists only on `/profile`, so when
 * both conditions are true, we know the sign-in screen is fully rendered.
 */
export async function signOutUi(page: Page): Promise<void> {
  if (!new URL(page.url()).pathname.startsWith('/profile')) await page.goto('/profile');
  await signOutButton(page).click();
  // QA-6: Wait for redirect away from /profile, then confirm the sign-in form
  // has appeared. The page's URL should change to "/" (the sign-in page), and
  // `Sign in with email and password` is unique to SignInPage (ProfilePage has Email
  // and Display Name but no such button).
  await expect(page).toHaveURL(/^[^#]*\/$/, { timeout: 10000 });
  await expect(usePasswordLink(page)).toBeVisible({ timeout: 5000 });
  // Also verify the Sign out button is gone (it exists only on /profile).
  await expect(signOutButton(page)).not.toBeVisible();
}

export interface StorageDump {
  databases: { name: string; version: number }[];
  contents: Record<string, Record<string, { keys: unknown[]; values: unknown[] }>>;
  localStorage: Record<string, string>;
  sessionStorage: Record<string, string>;
}

/** Everything stored for this origin. Only opens databases that are listed, so it never creates one. */
export async function dumpStorage(page: Page): Promise<StorageDump> {
  return page.evaluate(async () => {
    const dbs = (await indexedDB.databases()).map((d) => ({ name: d.name ?? '', version: d.version ?? 0 }));
    const contents: Record<string, Record<string, { keys: unknown[]; values: unknown[] }>> = {};
    for (const d of dbs) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const req = indexedDB.open(d.name, d.version);
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      contents[d.name] = {};
      for (const storeName of Array.from(db.objectStoreNames)) {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const keys = await new Promise<unknown[]>((res) => {
          const r = store.getAllKeys();
          r.onsuccess = () => res(r.result as unknown[]);
        });
        const values = await new Promise<unknown[]>((res) => {
          const r = store.getAll();
          r.onsuccess = () => res(r.result as unknown[]);
        });
        contents[d.name]![storeName] = { keys, values };
      }
      db.close();
    }
    const ls: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++)
      ls[localStorage.key(i)!] = localStorage.getItem(localStorage.key(i)!)!;
    const ss: Record<string, string> = {};
    for (let i = 0; i < sessionStorage.length; i++)
      ss[sessionStorage.key(i)!] = sessionStorage.getItem(sessionStorage.key(i)!)!;
    return { databases: dbs, contents, localStorage: ls, sessionStorage: ss };
  });
}

export function leaks(dump: unknown, markers: readonly string[]): string[] {
  const s = JSON.stringify(dump);
  return markers.filter((m) => s.includes(m));
}

/**
 * Starts a 50ms DOM poll (plus a MutationObserver) in every document of this page.
 * Any hit of a marker is reported with a timestamp. Survives navigations.
 */
export async function watchDom(page: Page, markers: readonly string[]): Promise<{ hits: string[] }> {
  const sink = { hits: [] as string[] };
  await page.exposeBinding('__privReport', (_src, hit: string) => {
    sink.hits.push(hit);
  });
  await page.addInitScript(
    (ms: string[]) => {
      const w = window as unknown as { __privReport(h: string): void; __privOn?: boolean };
      const seen = new Set<string>();
      const check = (why: string) => {
        if (!w.__privOn) return;
        const text = document.body?.innerText ?? '';
        const html = document.documentElement?.outerHTML ?? '';
        for (const m of ms) {
          if ((text.includes(m) || html.includes(m)) && !seen.has(m + why)) {
            seen.add(m + why);
            w.__privReport(
              `${new Date().toISOString()} ${why} ${m} :: ${text.slice(0, 300).replace(/\s+/g, ' ')}`,
            );
          }
        }
      };
      setInterval(() => check('poll'), 50);
      new MutationObserver(() => check('mutation')).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    },
    [...markers],
  );
  return sink;
}

export async function armWatch(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __privOn: boolean }).__privOn = true;
  });
  await page.addInitScript(() => {
    (window as unknown as { __privOn: boolean }).__privOn = true;
  });
}
