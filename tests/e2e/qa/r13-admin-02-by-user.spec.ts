import { test, expect } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';
import { apiFor, runId } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';
import {
  BY_USER,
  byUser,
  clearActivity,
  dropAdmins,
  freshAccount,
  freshAdmin,
  getStatus,
  seedDay,
} from '@e2e/qa/r13-admin-support';
import type { Account } from '@e2e/qa/r13-admin-support';
import { sql } from '@e2e/qa/groups-support';

/**
 * Plan §2 item 1 (API half): by-user "with correct numbers and working paging
 * and range". Seeds `analytics.daily_user_activity` directly (ENV-2: no local
 * consumer, same workaround as r12-me-support).
 *
 * The window is a fixed one in 2003 that no real traffic can be in, so the
 * list for it is exactly this file's users; stale rows from a crashed run are
 * wiped first. The tests share those rows, so the file is serial.
 *
 * Seed (day D1 = 2003-05-01, D2 = 2003-05-02, D3 = 2003-05-03):
 *   u1  D1 30 msgs + 1 react,  D2 20 msgs + 2 react   -> 50 / 3 / 2 days
 *   u2  D1 40 msgs                                    -> 40 / 0 / 1
 *   u3  D3 40 msgs + 5 react                          -> 40 / 5 / 1   (ties u2: userId asc)
 *   u4  D2 30 msgs                                    -> 30 / 0 / 1
 *   u5  D3 10 msgs                                    -> 10 / 0 / 1
 *   u6  nothing (registered, no rows) -> must never be listed
 */
test.describe.configure({ mode: 'serial' });

const D1 = '2003-05-01';
const D2 = '2003-05-02';
const D3 = '2003-05-03';
const WINDOW = `from=${D1}&to=${D3}`;

let admin: Account;
/** `request` from beforeAll cannot be reused in a test, so each test builds its own client. */
const api = (request: APIRequestContext): Api => apiFor(request, admin.token);
let users: Account[] = [];
let u6: Account;
let nonAdmin: Account;

test.beforeAll(async ({ request }) => {
  const id = runId();
  sql(`delete from analytics.daily_user_activity where day between '${D1}' and '${D3}'`);
  admin = await freshAdmin(request, `bu${id}`);
  nonAdmin = await freshAccount(request, `buna${id}`);
  users = [];
  for (let i = 0; i < 5; i++) users.push(await freshAccount(request, `bu${i}${id}`));
  u6 = await freshAccount(request, `bu6${id}`);
  const [u1, u2, u3, u4, u5] = users as [Account, Account, Account, Account, Account];
  seedDay(u1.id, D1, 30, 1);
  seedDay(u1.id, D2, 20, 2);
  seedDay(u2.id, D1, 40);
  seedDay(u3.id, D3, 40, 5);
  seedDay(u4.id, D2, 30);
  seedDay(u5.id, D3, 10);
});

test.afterAll(() => {
  clearActivity([...users, u6].map((u) => u.id));
  dropAdmins([admin.id]);
});

function expectedOrder(): Account[] {
  const [u1, u2, u3, u4, u5] = users as [Account, Account, Account, Account, Account];
  const tied = [u2, u3].sort((a, b) => (a.id < b.id ? -1 : 1));
  return [u1, ...tied, u4, u5];
}

test('by-user: busiest first, ties by userId, correct per-user numbers, idle users omitted', async ({
  request,
}) => {
  const page = await byUser(api(request), `?${WINDOW}`);
  console.log('by-user:', JSON.stringify(page));
  const want = expectedOrder();
  expect(page.items.map((i) => i.userId)).toEqual(want.map((u) => u.id));
  expect(page.nextCursor).toBeNull();

  const row = (u: Account) => page.items.find((i) => i.userId === u.id)!;
  const [u1, u2, u3] = users as [Account, Account, Account];
  expect(row(u1)).toMatchObject({ messagesSent: 50, reactionsGiven: 3, activeDays: 2, email: u1.email });
  expect(row(u2)).toMatchObject({ messagesSent: 40, reactionsGiven: 0, activeDays: 1, email: u2.email });
  expect(row(u3)).toMatchObject({ messagesSent: 40, reactionsGiven: 5, activeDays: 1 });
  expect(
    page.items.some((i) => i.userId === u6.id),
    'no activity in range = not listed',
  ).toBe(false);
  for (const i of page.items) expect(typeof i.displayName).toBe('string');
});

test('by-user: paging with limit=2 walks 2,2,1 with no repeat or gap, nextCursor null at the end', async ({
  request,
}) => {
  const want = expectedOrder().map((u) => u.id);
  const seen: string[] = [];
  const sizes: number[] = [];
  let cursor: string | null = null;
  for (let p = 0; p < 6; p++) {
    const q: string = `?${WINDOW}&limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
    const page = await byUser(api(request), q);
    sizes.push(page.items.length);
    seen.push(...page.items.map((i) => i.userId));
    cursor = page.nextCursor;
    if (cursor === null) break;
  }
  console.log('page sizes:', sizes.join(','));
  expect(seen).toEqual(want);
  expect(sizes).toEqual([2, 2, 1]);
  expect(cursor).toBeNull();
});

test('by-user: an exact multiple of the limit still ends cleanly (limit=5 and limit=1)', async ({
  request,
}) => {
  const five = await byUser(api(request), `?${WINDOW}&limit=5`);
  expect(five.items).toHaveLength(5);
  // either null, or a cursor whose next page is empty: never a repeated row
  if (five.nextCursor !== null) {
    const next = await byUser(
      api(request),
      `?${WINDOW}&limit=5&cursor=${encodeURIComponent(five.nextCursor)}`,
    );
    expect(next.items).toEqual([]);
    expect(next.nextCursor).toBeNull();
  }
  const one = await byUser(api(request), `?${WINDOW}&limit=1`);
  expect(one.items).toHaveLength(1);
  expect(one.nextCursor).not.toBeNull();
});

test('by-user: the range selects days — D2 only, D1 only, and an empty range', async ({ request }) => {
  const d2 = await byUser(api(request), `?from=${D2}&to=${D2}`);
  const [u1, , , u4] = users as [Account, Account, Account, Account, Account];
  expect(d2.items.map((i) => [i.userId, i.messagesSent, i.activeDays])).toEqual([
    [u4.id, 30, 1],
    [u1.id, 20, 1],
  ]);

  const d1 = await byUser(api(request), `?from=${D1}&to=${D1}`);
  expect(d1.items.map((i) => i.messagesSent)).toEqual([40, 30]);

  const none = await byUser(api(request), `?from=2003-06-01&to=2003-06-30`);
  expect(none).toEqual({ items: [], nextCursor: null });
});

test('by-user: inclusive ends — a row on `to` and on `from` both count', async ({ request }) => {
  const edge = await byUser(api(request), `?from=${D3}&to=${D3}`);
  expect(edge.items.map((i) => i.messagesSent)).toEqual([40, 10]);
});

test('by-user: bad input is a 4xx, never a 500 — limit 0 / 101, junk cursor, junk dates', async ({
  request,
}) => {
  const out: Record<string, number> = {};
  for (const q of [
    'limit=0',
    'limit=101',
    'limit=abc',
    'cursor=%%%junk',
    'from=not-a-date',
    `from=${D3}&to=${D1}`,
  ]) {
    out[q] = await getStatus(request, `${BY_USER}?${q}`, admin.token);
  }
  console.log('bad-input statuses:', JSON.stringify(out));
  for (const [q, s] of Object.entries(out)) {
    expect(s, q).toBeGreaterThanOrEqual(400);
    expect(s, q).toBeLessThan(500);
  }
});

test('by-user: a non-admin gets 403 and no figures, even with a valid range', async ({ request }) => {
  expect(await getStatus(request, `${BY_USER}?${WINDOW}`, nonAdmin.token)).toBe(403);
});

test('by-user: the default range (no from/to) does not list 2003 rows, and answers 200', async ({
  request,
}) => {
  const page = await byUser(api(request), '');
  expect(page.items.some((i) => users.some((u) => u.id === i.userId))).toBe(false);
});
