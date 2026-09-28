import { execFileSync } from 'node:child_process';
import type { APIRequestContext, APIResponse } from '@playwright/test';

/**
 * QA-only helpers. Not a spec file (no `.spec.ts`) so Playwright does not
 * collect it. Owned by the groups evaluator; files `tests/e2e/qa/groups-*`.
 */

const PG = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

/** A single value straight out of Postgres — the screen and the API both get to be wrong. */
export function sql(query: string): string {
  return execFileSync('psql', [PG, '-At', '-c', query], { encoding: 'utf8' }).trim();
}

export function rows(query: string): string[][] {
  const out = sql(query);
  return out.length === 0 ? [] : out.split('\n').map((line) => line.split('|'));
}

export const AN_ID = '00000000-0000-4000-8000-00000000000a';
export const BINH_ID = '00000000-0000-4000-8000-00000000000b';
export const CHI_ID = '00000000-0000-4000-8000-00000000000c';
export const CHI = 'chi@example.com';

export interface SentMessage {
  readonly id: string;
  readonly seq: number;
  readonly body: string;
}

/**
 * A raw call with any verb — the shared fixture's `status()` has no `patch`,
 * and FR-2.6 is a PATCH. Returns the response so a test can read the body too.
 */
export function rawFor(request: APIRequestContext, token: string) {
  const headers = { Authorization: `Bearer ${token}` };
  return async (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    data?: unknown,
  ): Promise<APIResponse> =>
    request.fetch(`/api/v1${path}`, {
      method: method.toUpperCase(),
      headers,
      ...(data === undefined ? {} : { data }),
    });
}

export interface MemberRow {
  readonly userId: string;
  readonly role: string;
  readonly joinedAtSeq: number;
}
