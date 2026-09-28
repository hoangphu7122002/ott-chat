import type { APIRequestContext, Page, Request, Route } from '@playwright/test';
import type { Api } from '@e2e/support/fixtures';

/** qa-offline helpers (release #10, D-119). Nothing here reads the implementation. */

export interface Sent {
  readonly id: string;
  readonly seq: number;
}

export async function send(api: Api, conversationId: string, body: string): Promise<Sent> {
  return (await api.post(`/conversations/${conversationId}/messages`, {
    clientMsgId: crypto.randomUUID(),
    kind: 'text',
    body,
  })) as Sent;
}

export async function retract(
  request: APIRequestContext,
  token: string,
  conv: string,
  msg: string,
): Promise<number> {
  const r = await request.patch(`/api/v1/conversations/${conv}/messages/${msg}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return r.status();
}

export async function react(
  request: APIRequestContext,
  token: string,
  conv: string,
  msg: string,
  code: string,
): Promise<number> {
  const r = await request.put(`/api/v1/conversations/${conv}/messages/${msg}/reactions`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { code },
  });
  return r.status();
}

/** Every API request this page makes, with the time it was issued and (if any) answered. */
export interface NetEntry {
  readonly method: string;
  readonly url: string;
  readonly path: string;
  readonly at: number;
  answeredAt?: number;
  status?: number;
}

export function recordApi(page: Page): NetEntry[] {
  const log: NetEntry[] = [];
  const byReq = new Map<Request, NetEntry>();
  page.on('request', (req) => {
    const u = new URL(req.url());
    if (!u.pathname.startsWith('/api/')) return;
    const e: NetEntry = { method: req.method(), url: req.url(), path: u.pathname + u.search, at: Date.now() };
    byReq.set(req, e);
    log.push(e);
  });
  page.on('response', (res) => {
    const e = byReq.get(res.request());
    if (e) {
      e.answeredAt = Date.now();
      e.status = res.status();
    }
  });
  return log;
}

export const CONVERSATIONS_OR_MESSAGES = /\/api\/v1\/conversations(\/|\?|$)/;
export const MESSAGES = /\/api\/v1\/conversations\/[^/]+\/messages/;

/** Hold matching requests unanswered until `release()`; GETs only, so nothing we send is lost. */
export async function hold(
  page: Page,
  pattern: RegExp,
): Promise<{ held: string[]; release: () => Promise<void> }> {
  const pending: Route[] = [];
  const held: string[] = [];
  const handler = (route: Route) => {
    if (route.request().method() !== 'GET') return route.continue();
    held.push(route.request().url());
    pending.push(route);
    return undefined;
  };
  await page.route(pattern, handler);
  return {
    held,
    release: async () => {
      await page.unroute(pattern, handler);
      for (const r of pending.splice(0)) await r.continue().catch(() => undefined);
    },
  };
}

/** Delay matching GETs by `ms` (to make "before the network answers" measurable). */
export async function delay(page: Page, pattern: RegExp, ms: number): Promise<void> {
  await page.route(pattern, async (route) => {
    if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, ms));
    await route.continue().catch(() => undefined);
  });
}

/** Every IndexedDB database on this origin, every store, keys + values, as one JSON string per db. */
export async function dumpIdb(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const out: Record<string, string> = {};
    if (typeof indexedDB === 'undefined' || indexedDB === null) return out;
    const dbs = await indexedDB.databases();
    for (const info of dbs) {
      if (!info.name) continue;
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(info.name as string);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const stores: Record<string, { keys: unknown[]; values: unknown[] }> = {};
      for (const s of Array.from(db.objectStoreNames)) {
        stores[s] = await new Promise((res, rej) => {
          const tx = db.transaction(s, 'readonly');
          const st = tx.objectStore(s);
          const k = st.getAllKeys();
          const v = st.getAll();
          tx.oncomplete = () => res({ keys: k.result, values: v.result });
          tx.onerror = () => rej(tx.error);
        });
      }
      db.close();
      out[info.name] = JSON.stringify(stores);
    }
    return out;
  });
}

export const allIdb = async (page: Page): Promise<string> => Object.values(await dumpIdb(page)).join('\n');

/**
 * The cached **thread history** only — the `messages` object store, never the
 * conversation list (T30).
 *
 * `allIdb(page).includes(body)` is every spec's "is it cached yet?" probe, and
 * for the *newest* message of a conversation it answers `true` as soon as the
 * **list** is written, because a conversation row carries that message as its
 * `lastMessagePreview`. So a spec waiting for a thread to be cached stopped
 * waiting one write-through flush early, closed the browser and then asserted
 * about a history that was never saved. It is the T14 lesson — the preview line
 * repeats the newest body — reaching IndexedDB instead of the DOM.
 *
 * Scoped to the one store that means "the messages of this conversation", so
 * the probe can only be satisfied by the thing it names.
 */
export async function cachedThread(page: Page): Promise<string> {
  const dbs = await dumpIdb(page);
  return Object.values(dbs)
    .map((raw) => (JSON.parse(raw) as Record<string, unknown>).messages)
    .map((store) => JSON.stringify(store ?? null))
    .join('\n');
}
