import { expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { PASSWORD, runId, apiFor } from '@e2e/support/fixtures';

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

export async function signInUi(page: Page, email: string, waitShell = true): Promise<void> {
  if (!page.url().startsWith('http')) await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  if (waitShell) await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

export async function signOutUi(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email')).toBeVisible();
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
