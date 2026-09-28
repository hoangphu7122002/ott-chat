import { test, expect } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import {
  clearMyActivityRows,
  freshUser,
  getMyActivity,
  seedMyActivityRow,
  waitForMyActivity,
} from '@e2e/qa/r12-me-support';

/**
 * Plan §2 item 2 — "`GET /analytics/me?userId=<other>` still answers with
 * the caller's own figures. There is no way to read another user's
 * figures." Backed by D-124: the user id is the verified caller's, never a
 * request parameter, so the route cannot name another user "by construction".
 */

test('D-124: ?userId=<other> is ignored — the caller always gets their own figures', async ({ request }) => {
  const id = runId();
  const a = await freshUser(request, `a${id}`);
  const b = await freshUser(request, `b${id}`);

  // ENV-2 (`.agent/release-12/ENV-2.md`, `r12-me-support.ts`): the local
  // stack has no analytics consumer, so a real send never reaches
  // `daily_user_activity`. Seeded rows are the ground truth this route reads
  // — see `seedMyActivityRow`'s doc comment for the measurement.
  try {
    seedMyActivityRow(a.id, { messagesSent: 2, reactionsGiven: 0 });
    seedMyActivityRow(b.id, { messagesSent: 7, reactionsGiven: 0 });

    const settledA = await waitForMyActivity(a.api, (act) => act.totals.messagesSent === 2, {
      label: 'A settled',
    });
    const settledB = await waitForMyActivity(b.api, (act) => act.totals.messagesSent === 7, {
      label: 'B settled',
    });
    console.log('A settled:', JSON.stringify(settledA), '| B settled:', JSON.stringify(settledB));

    // A's own token, but asking with B's userId in the query.
    const asA = await getMyActivity(a.api, `?userId=${b.id}`);
    console.log('A calling ?userId=<B> ->', JSON.stringify(asA));
    expect(asA.totals.messagesSent, 'A must still get A’s own count, not B’s').toBe(2);
    expect(asA.totals.messagesSent, 'must not equal B’s count').not.toBe(7);

    // Same with a garbage / non-existent userId — still A's own figures, not an error.
    const asAGarbage = await getMyActivity(a.api, '?userId=not-a-real-user-id');
    console.log('A calling ?userId=garbage ->', JSON.stringify(asAGarbage));
    expect(asAGarbage.totals.messagesSent, 'a garbage userId must not change or break the answer').toBe(2);
  } finally {
    clearMyActivityRows([a.id, b.id]);
  }
});

test('D-124/NFR-6: GET /analytics/me requires a token — 401 without one, and with a bad one', async ({
  request,
}) => {
  const bad: string[] = [];
  for (const [label, headers] of [
    ['none', {}],
    ['garbage', { Authorization: 'Bearer not-a-jwt' }],
    ['empty', { Authorization: 'Bearer ' }],
    ['basic', { Authorization: 'Basic YWRtaW46YWRtaW4=' }],
  ] as const) {
    const r = await request.get('/api/v1/analytics/me', { headers });
    console.log(`[me 401] ${label} -> ${r.status()}`);
    if (r.status() !== 401) bad.push(`${label} -> ${r.status()} ${(await r.text()).slice(0, 200)}`);
  }
  expect(bad, 'every call without a valid token must be 401').toEqual([]);
});

test('D-124: the same rule holds with ?userId=<other> attached to an unauthenticated call', async ({
  request,
}) => {
  const id = runId();
  const r = await request.get(
    `/api/v1/analytics/me?userId=00000000-0000-4000-8000-00000000000${id.length % 10}`,
  );
  console.log('[me 401 + userId] ->', r.status());
  expect(r.status()).toBe(401);
});
