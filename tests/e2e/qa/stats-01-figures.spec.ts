import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { ADMIN_URL, adminSettled, adminSignIn, dropAdmins, freshAdmin } from '@e2e/qa/r13-admin-support';

// D-125 (release #13): the six system routes are admin-only and the System page
// moved from the user web to the admin app (http://localhost:5174). The intent
// of this file is unchanged — the system figures are right — so it now runs as
// a fresh admin (an `identity.account_roles` admin row inserted by SQL), via the API and the
// admin app, instead of as the plain user `AN`.

const OUT = tmpdir();
const admins: string[] = [];
test.afterAll(() => dropAdmins(admins));

test('FR-6: the admin dashboard renders every figure', async ({ browser, request }) => {
  const admin = await freshAdmin(request, 'st01');
  admins.push(admin.id);
  const page = await (await browser.newContext()).newPage();

  const calls: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/analytics')) calls.push(`${r.status()} ${r.url()}`);
  });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await adminSignIn(page, admin.email);
  await adminSettled(page);
  const links = await page.getByRole('link').allInnerTexts();
  console.log('LINKS:', JSON.stringify(links));
  await page.goto(ADMIN_URL);
  await page.waitForLoadState('networkidle');
  const body = await page.locator('body').innerText();
  writeFileSync(`${OUT}/stats-page.txt`, body);
  writeFileSync(
    `${OUT}/stats-calls.txt`,
    calls.join('\n') + '\n--- console errors ---\n' + errors.join('\n'),
  );
  console.log('URL:', page.url());
  console.log('--- CALLS ---\n' + calls.join('\n'));
  console.log('--- BODY ---\n' + body);
  await page.screenshot({ path: `${OUT}/stats.png`, fullPage: true });
  expect(body).not.toContain('Could not load');
  expect(
    calls.filter((c) => !c.startsWith('200')),
    'every analytics call is 200 for an admin',
  ).toEqual([]);
});
