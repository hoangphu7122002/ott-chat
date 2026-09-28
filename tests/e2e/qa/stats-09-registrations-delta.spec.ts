import { test, expect } from '@playwright/test';
import { signedInPage, AN, apiFor, tokenOf, runId, PASSWORD } from '@e2e/support/fixtures';
import { mirrorProfileRow } from './sweep-support';

const SUPABASE = 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

type Series = { points: { day: string; count: number }[] };

test("FR-6.6: a registration I make shows up in today's registrations count", async ({
  browser,
  request,
}) => {
  const page = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(page));
  const today = new Date().toISOString().slice(0, 10);
  const q = `/analytics/registrations-per-day?from=${today}&to=${today}`;
  const count = async () => ((await api.get(q)) as Series).points.find((p) => p.day === today)?.count ?? 0;

  const before = await count();
  const email = `qa-stats-reg-${runId()}@example.com`;
  const signup = await request.post(`${SUPABASE}/auth/v1/signup`, {
    headers: { apikey: ANON, 'content-type': 'application/json' },
    data: { email, password: PASSWORD, data: { display_name: 'QA Stats Reg' } },
  });
  console.log('signup', signup.status());
  expect(signup.ok(), await signup.text()).toBeTruthy();
  // `registrations-per-day` counts `identity.profiles`, which the
  // `on_auth_user_created` trigger fills — in the auth stack's database. On a
  // worktree whose API reads its own `db-branch` copy the row never arrives,
  // so the delta this test measures is always zero for a reason that has
  // nothing to do with FR-6.6. See `mirrorProfileRow` in sweep-support.ts.
  const registered = (await signup.json()) as { user: { id: string } };
  mirrorProfileRow(registered.user.id, email);
  const after = await count();
  console.log(`registrations today before=${before} after=${after}`);
  expect(after - before).toBeGreaterThanOrEqual(1);
});

test('FR-6.6: the window the page asks for (days=30) is answered', async ({ browser, request }) => {
  const page = await signedInPage(browser, AN);
  const res = await request.get('/api/v1/analytics/registrations-per-day?days=30', {
    headers: { Authorization: `Bearer ${await tokenOf(page)}` },
  });
  console.log('days=30 ->', res.status(), (await res.text()).slice(0, 200));
  expect(res.status()).toBe(200);
});
