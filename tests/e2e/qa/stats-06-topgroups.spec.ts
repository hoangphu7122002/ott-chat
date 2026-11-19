import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { groupWith, runId, BINH } from '@e2e/support/fixtures';
import { ADMIN_URL, adminSettled, adminSignIn, dropAdmins, freshAdmin } from '@e2e/qa/r13-admin-support';
import { PG } from './groups-support';
import { REAL_ANALYTICS } from './ui-support';

// D-125 (release #13): the six system routes are admin-only and the System page
// moved from the user web to the admin app (http://localhost:5174). The intent
// of this file is unchanged — the system figures are right — so it now runs as
// a fresh admin (an `identity.account_roles` admin row inserted by SQL), via the API and the
// admin app, instead of as the plain user `AN`.

const OUT = tmpdir();
const admins: string[] = [];
test.afterAll(() => dropAdmins(admins));
// The same guarded URL the groups specs use, not a second hardcoded one: this
// file's copy also defaulted to the shared `postgres` database while its HTTP
// went to this worktree's API. See `groups-support.ts` (T24).
const sql = (q: string): string => execFileSync('psql', [PG, '-tAc', q]).toString().trim();

test('FR-6: do the charts expose any number at all (axis / label / tooltip)?', async ({
  browser,
  request,
}) => {
  const admin = await freshAdmin(request, 'st06a');
  admins.push(admin.id);
  const page = await (await browser.newContext()).newPage();
  await adminSignIn(page, admin.email);
  await adminSettled(page);
  await page.goto(ADMIN_URL);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);

  const dump = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('h3, h2')).map((h) => {
      const scope = (h.closest('section,article,div') as HTMLElement) ?? h.parentElement!;
      const marks = Array.from(scope.querySelectorAll('svg *'));
      return {
        title: h.textContent?.trim(),
        text: (scope.innerText ?? '').replace(/\s+/g, ' ').slice(0, 200),
        titleAttrs: marks.map((m) => m.getAttribute('title')).filter(Boolean),
        ariaLabels: marks.map((m) => m.getAttribute('aria-label')).filter(Boolean),
        svgTitleEls: Array.from(scope.querySelectorAll('svg title')).map((t) => t.textContent),
        svgText: Array.from(scope.querySelectorAll('svg text')).map((t) => t.textContent),
        svgRole: Array.from(scope.querySelectorAll('svg')).map(
          (s) => s.getAttribute('role') ?? s.getAttribute('aria-label'),
        ),
      };
    });
    return cards;
  });
  writeFileSync(`${OUT}/chart-numbers.json`, JSON.stringify(dump, null, 2));
  for (const c of dump) {
    if (!c.title) continue;
    console.log(
      `"${c.title}" svgText=${JSON.stringify(c.svgText)} svgTitles=${JSON.stringify(c.svgTitleEls)} titleAttrs=${JSON.stringify(c.titleAttrs)} aria=${JSON.stringify(c.ariaLabels)} svgRole=${JSON.stringify(c.svgRole)}`,
    );
  }
});

test('FR-6.4: does "Most active groups" render at all when the rollup HAS a row for a real group?', async ({
  browser,
  request,
}) => {
  const id = runId();
  const admin = await freshAdmin(request, 'st06b');
  admins.push(admin.id);
  const api = admin.api;
  const page = await (await browser.newContext()).newPage();
  const name = `qa-top-${id}`;
  const cid = await groupWith(api, name, [BINH]);

  console.log('top-groups before:', JSON.stringify(await api.get('/analytics/top-groups?limit=5')));

  // The local stack has no Lambda consumer, so nothing writes the rollup.
  // Write ONE row for MY OWN group, in the reported window, to exercise the
  // read path the page depends on. Nothing else in this test touches state
  // it did not create.
  const today = sql(`select current_date`);
  sql(
    `insert into analytics.daily_conversation_activity (day, conversation_id, messages_sent)
     values ('${today}', '${cid}', 4242)
     on conflict (day, conversation_id) do update set messages_sent = excluded.messages_sent`,
  );

  const after = (await api.get('/analytics/top-groups?limit=5')) as {
    groups: { name?: string; conversationId?: string; messagesSent?: number }[];
  };
  console.log('top-groups after seeding my own group:', JSON.stringify(after));

  await adminSignIn(page, admin.email);
  await adminSettled(page);
  await page.goto(ADMIN_URL);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  const body = await page.locator('body').innerText();
  writeFileSync(`${OUT}/topgroups-page.txt`, body);
  console.log(
    'page shows my group name:',
    body.includes(name),
    '| page shows the count:',
    body.includes('4242'),
    '| still shows the excuse:',
    body.includes('No data yet'),
  );
  await page.screenshot({ path: `${OUT}/topgroups.png`, fullPage: true });

  sql(`delete from analytics.daily_conversation_activity where conversation_id = '${cid}'`);

  expect(after.groups.length, 'the API must rank my group once the rollup has a row').toBeGreaterThan(0);
  // Historic note (release #8): the screen then drew `analyticsService.mock.ts`
  // because `VITE_USE_MOCK_ANALYTICS` was `true` in `clients/web/.env.local` — which is why `body` names "Study group" and
  // "Course project" and never this run's group, whatever the rollup says.
  // See REAL_ANALYTICS in ui-support.ts; flip the flag and this asserts again.
  if (REAL_ANALYTICS) {
    expect(body, 'the page must name my group').toContain(name);
  } else {
    test.info().annotations.push({
      type: 'not-asserted',
      description:
        'the statistics screen is on VITE_USE_MOCK_ANALYTICS=true, so it shows invented figures rather than this API response; set E2E_REAL_ANALYTICS=1 with the flag off',
    });
  }
});

test('FR-6.4: most active groups are ranked by message count', async ({ request }) => {
  const id = runId();
  const admin = await freshAdmin(request, 'st06c');
  admins.push(admin.id);
  const api = admin.api;
  const lo = await groupWith(api, `qa-rank-lo-${id}`, [BINH]);
  const hi = await groupWith(api, `qa-rank-hi-${id}`, [BINH]);
  const today = sql(`select current_date`);
  sql(`insert into analytics.daily_conversation_activity (day, conversation_id, messages_sent)
       values ('${today}', '${lo}', 900001), ('${today}', '${hi}', 900002)
       on conflict (day, conversation_id) do update set messages_sent = excluded.messages_sent`);
  try {
    const r = (await api.get('/analytics/top-groups?limit=5')) as {
      groups: { conversationId: string; messageCount: number }[];
    };
    console.log('ranked:', JSON.stringify(r.groups.slice(0, 3)));
    const ids = r.groups.map((g) => g.conversationId);
    expect(ids.indexOf(hi)).toBe(0);
    expect(ids.indexOf(lo)).toBe(1);
    const counts = r.groups.map((g) => g.messageCount);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  } finally {
    sql(`delete from analytics.daily_conversation_activity where conversation_id in ('${lo}','${hi}')`);
  }
});
