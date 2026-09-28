import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { APIRequestContext, APIResponse } from '@playwright/test';

/**
 * QA-only helpers. Not a spec file (no `.spec.ts`) so Playwright does not
 * collect it. Owned by the groups evaluator; files `tests/e2e/qa/groups-*`.
 */

/**
 * ### The database these specs read
 *
 * This file used to be `postgresql://…:54322/postgres`, hardcoded — the local
 * stack's **shared default** database. Every HTTP call the same specs make
 * goes through `baseURL` to this worktree's API, which is `ott_ui_redesign`.
 * So the suite wrote to one database and asserted about another: every
 * `select … where id='<the id the API just returned>'` came back empty, and
 * on a machine where another session is live against `postgres` it was also
 * reaching into that session's working state with arbitrary SQL (T24).
 *
 * The URL is now taken from `DATABASE_URL` — the same variable the API, the
 * integration tests and `scripts/seed-ui-demo.sh` use, so "the database the
 * API is using" and "the database these queries read" cannot drift apart
 * again. `make test-e2e-qa` exports it from `.env`; when Playwright is run
 * directly and the variable is absent, `.env` at the repo root is read here
 * for the same value, and only then does a default apply — and the default is
 * this worktree's `ott_ui_redesign`, never `postgres`.
 *
 * ### The guard
 *
 * Modelled on `guard_database_url` in `scripts/seed-ui-demo.sh`, for the same
 * reason and with the same three cases: a URL can name a host in the
 * authority, in the userinfo as a decoy (the host is what follows the **last**
 * `@`), or in a `host=` / `hostaddr=` query parameter that libpq honours over
 * the authority. `sql()` shells out to `psql` with whatever a spec passes, so
 * a URL that is not local is a remote database being handed arbitrary SQL by
 * a test.
 *
 * It also refuses the shared `postgres` database outright unless
 * `QA_ALLOW_DEFAULT_DB=1` — the same escape hatch, the same deliberate
 * opt-in, as the seed script's `SEED_ALLOW_DEFAULT_DB=1`.
 */
function guardDatabaseUrl(url: string): string {
  const die = (why: string): never => {
    throw new Error(`tests/e2e/qa: refusing to run psql — ${why}\n  DATABASE_URL=${url}`);
  };

  if (!/^postgres(ql)?:\/\//.test(url)) die('DATABASE_URL is not a postgres:// or postgresql:// URL');

  const rest = url.slice(url.indexOf('://') + 3);
  const [beforeQuery, query = ''] = [
    rest.includes('?') ? rest.slice(0, rest.indexOf('?')) : rest,
    rest.includes('?') ? rest.slice(rest.indexOf('?') + 1) : '',
  ];
  if (/(^|&)hostaddr?=/.test(query) || /(^|&)host=/.test(query)) {
    die('the URL carries a host= / hostaddr= query parameter, which overrides the host in the URL');
  }

  const authority = beforeQuery.includes('/') ? beforeQuery.slice(0, beforeQuery.indexOf('/')) : beforeQuery;
  // The host is what follows the LAST '@': `x@evil.example.com@127.0.0.1/db`
  // parses to "x" if you stop at the first one, and libpq connects to evil.
  const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
  const host = hostPort.startsWith('[') ? hostPort.slice(1, hostPort.indexOf(']')) : hostPort.split(':')[0];
  if (host !== '127.0.0.1') die(`the host is '${host || '<empty>'}', not the literal 127.0.0.1`);

  const path = beforeQuery.includes('/') ? beforeQuery.slice(beforeQuery.indexOf('/') + 1) : '';
  const dbname = path.split('/')[0] ?? '';
  if (dbname.length === 0) die('the URL names no database');
  if (dbname === 'postgres' && process.env.QA_ALLOW_DEFAULT_DB !== '1') {
    die(
      "the database is the shared local default 'postgres', which another checkout may be live " +
        'against. Point DATABASE_URL at this worktree’s database (ott_ui_redesign), or set ' +
        'QA_ALLOW_DEFAULT_DB=1 if you really mean the shared one',
    );
  }
  return url;
}

/**
 * `DATABASE_URL` out of the repo-root `.env`, for a run that did not export it
 * — `pnpm exec playwright test tests/e2e/qa` straight from a shell. Playwright
 * resolves its `testDir` against the directory holding `playwright.config.ts`,
 * so the repo root is `process.cwd()`; the parents are a cheap insurance
 * against being invoked from somewhere else.
 */
function fromDotEnv(): string | undefined {
  for (const dir of ['.', '..', '../..']) {
    try {
      const text = readFileSync(resolve(process.cwd(), dir, '.env'), 'utf8');
      const line = text.split('\n').find((l) => l.trimStart().startsWith('DATABASE_URL='));
      if (line !== undefined) {
        return line
          .slice(line.indexOf('=') + 1)
          .trim()
          .replace(/^["']|["']$/g, '');
      }
    } catch {
      // no .env here — try the next one up.
    }
  }
  return undefined;
}

/** The one database this suite reads — the same one its HTTP calls write to. */
export const PG = guardDatabaseUrl(
  process.env.DATABASE_URL ??
    fromDotEnv() ??
    'postgresql://postgres:postgres@127.0.0.1:54322/ott_ui_redesign',
);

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
