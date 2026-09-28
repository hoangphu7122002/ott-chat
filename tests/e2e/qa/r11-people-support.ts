import type { APIRequestContext, Page } from '@playwright/test';
import { apiFor } from '@e2e/support/fixtures';
import { register, signInAs } from './sweep-support';
import type { Fresh } from './sweep-support';

export { register, signInAs, apiFor };
export type { Fresh };

export const API = 'http://localhost:3000/api/v1';

export async function raw(
  request: APIRequestContext,
  token: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  data?: unknown,
): Promise<{ status: number; body: string }> {
  const r = await request.fetch(`/api/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    ...(data === undefined ? {} : { data }),
  });
  return { status: r.status(), body: await r.text() };
}

/** Contacts (friends) ids for a token, via GET /contacts. */
export async function contactIds(request: APIRequestContext, token: string): Promise<string[]> {
  const r = await raw(request, token, 'GET', '/contacts');
  const j = JSON.parse(r.body) as unknown;
  const arr = (Array.isArray(j) ? j : ((j as { items?: unknown[] }).items ?? [])) as Record<
    string,
    unknown
  >[];
  return arr.map((c) => String(c.contactId));
}

export async function pair(request: APIRequestContext, tag: string): Promise<[Fresh, Fresh]> {
  return [await register(request, `${tag}a`), await register(request, `${tag}b`)];
}

export const main = (page: Page) => page.getByRole('main');
