import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { groupWith, runId, BINH } from '@e2e/support/fixtures';
import { ADMIN_URL, adminSettled, adminSignIn, dropAdmins, freshAdmin } from '@e2e/qa/r13-admin-support';

// D-125 (release #13): the six system routes are admin-only and the System page
// moved from the user web to the admin app (http://localhost:5174). The intent
// of this file is unchanged — the system figures are right — so it now runs as
// a fresh admin (an `identity.account_roles` admin row inserted by SQL), via the API and the
// admin app, instead of as the plain user `AN`.

const OUT = tmpdir();
const admins: string[] = [];
test.afterAll(() => dropAdmins(admins));

test('FR-6: each figure, its markup, and whether sending a message moves it', async ({
  browser,
  request,
}) => {
  const id = runId();
  const admin = await freshAdmin(request, 'st05');
  admins.push(admin.id);
  const api = admin.api;
  const page = await (await browser.newContext()).newPage();

  const snap = async (label: string) => {
    const endpoints = [
      ['FR-6.1 messages-per-day', '/analytics/messages-per-day?days=30'],
      ['FR-6.2 dau', '/analytics/dau?days=30'],
      ['FR-6.3 by-kind', '/analytics/by-kind?days=30'],
      ['FR-6.5 reactions', '/analytics/reactions?days=30'],
      ['FR-6.4 top-groups', '/analytics/top-groups?limit=5'],
      ['FR-6.6 registrations (from/to)', '/analytics/registrations-per-day?from=2026-08-29&to=2026-09-27'],
    ] as const;
    const out: Record<string, string> = {};
    for (const [name, path] of endpoints) {
      try {
        out[name] = JSON.stringify(await api.get(path));
      } catch (e) {
        out[name] = `THREW: ${String(e).slice(0, 120)}`;
      }
    }
    console.log(`--- ${label} ---`);
    for (const [k, v] of Object.entries(out))
      console.log(`${k}: ${v.length > 300 ? v.slice(0, 300) + '…' : v}`);
    return out;
  };

  const before = await snap('BEFORE sending');

  // Build my own world and send into it.
  const cid = await groupWith(api, `qa-stats-${id}`, [BINH]);
  for (let i = 0; i < 3; i++) {
    await api.post(`/conversations/${cid}/messages`, {
      kind: 'text',
      body: `stat-${id}-${i}`,
      clientMsgId: crypto.randomUUID(),
    });
  }
  const msgs = (await api.get(`/conversations/${cid}/messages?limit=10`)) as { items: { id: string }[] };
  await api.put(`/conversations/${cid}/messages/${msgs.items[0]!.id}/reactions`, { code: 'heart' });
  await page.waitForTimeout(2000);

  const after = await snap('AFTER sending 3 messages + 1 heart');
  for (const k of Object.keys(before)) {
    console.log(`MOVED? ${k}: ${before[k] === after[k] ? 'no change' : 'CHANGED'}`);
  }

  // Now the rendered page.
  const statuses: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/analytics/')) statuses.push(`${r.status()} ${r.url().split('/api/v1')[1]}`);
  });
  await adminSignIn(page, admin.email);
  await adminSettled(page);
  await page.goto(ADMIN_URL);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(2000);
  console.log('--- analytics responses on the page ---\n' + statuses.join('\n'));

  const cards = await page.evaluate(() => {
    const heads = Array.from(document.querySelectorAll('h1,h2,h3,h4'));
    return heads.map((h) => {
      const card = h.closest('section,article,div') as HTMLElement | null;
      const scope = card ?? (h.parentElement as HTMLElement);
      return {
        title: h.textContent?.trim() ?? '',
        text: (scope.innerText ?? '').replace(/\s+/g, ' ').slice(0, 400),
        svgPaths: scope.querySelectorAll('svg path, svg rect, svg circle, svg polyline').length,
        hasDigit: /\d/.test(scope.innerText ?? ''),
      };
    });
  });
  writeFileSync(`${OUT}/figure-cards.json`, JSON.stringify(cards, null, 2));
  for (const c of cards) {
    console.log(`FIGURE "${c.title}" digits=${c.hasDigit} svgMarks=${c.svgPaths}\n    text: ${c.text}`);
  }
  await page.screenshot({ path: `${OUT}/stats-detail.png`, fullPage: true });

  const body = await page.locator('body').innerText();
  expect(body, 'no figure may fail to load').not.toMatch(/Could not load|Loading…/);
});

test('FR-6: a range in the far past — is a day with no activity a zero, or omitted?', async ({ request }) => {
  const admin = await freshAdmin(request, 'st05b');
  admins.push(admin.id);
  const api = admin.api;

  for (const path of [
    '/analytics/messages-per-day?days=30',
    '/analytics/messages-per-day?days=365',
    '/analytics/messages-per-day?from=2001-01-01&to=2001-01-31',
    '/analytics/dau?from=2001-01-01&to=2001-01-31',
    '/analytics/registrations-per-day?from=2001-01-01&to=2001-01-31',
    '/analytics/registrations-per-day?from=2026-09-27&to=2026-09-27',
  ]) {
    try {
      const r = (await api.get(path)) as { points?: { day: string; count: number }[] };
      const pts = r.points ?? [];
      console.log(
        `${path} -> n=${pts.length} first=${pts[0]?.day} last=${pts.at(-1)?.day} nonzero=${JSON.stringify(pts.filter((p) => p.count))}`,
      );
    } catch (e) {
      console.log(`${path} -> REJECTED ${(String(e).split('\n')[0] ?? '').slice(0, 160)}`);
    }
  }
});
