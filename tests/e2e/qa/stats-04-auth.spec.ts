import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { signedInPage, tokenOf, apiFor, groupWith, runId, PASSWORD, AN, BINH } from '@e2e/support/fixtures';

const OUT = tmpdir();

test('FR-1.2: sign in, then sign out', async ({ browser }) => {
  const page = await signedInPage(browser, AN);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Password')).toBeVisible({ timeout: 10000 });
  const left = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))));
  console.log('localStorage after sign out:', left);
  expect(JSON.parse(left)['ott.auth.token'] ?? null, 'the access token must not survive sign out').toBeNull();
});

test('FR-1.2: a wrong password gives an error that does not reveal whether the email exists', async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await page.getByLabel('Email').fill(AN);
  await page.getByLabel('Password').fill('definitely-not-the-password');
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForTimeout(1500);
  const known = await page.locator('body').innerText();

  await page.getByLabel('Email').fill(`nobody-${runId()}@example.com`);
  await page.getByLabel('Password').fill('definitely-not-the-password');
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForTimeout(1500);
  const unknown = await page.locator('body').innerText();

  console.log(
    'KNOWN email + wrong password  ->',
    JSON.stringify(known.split('\n').filter(Boolean).slice(-3)),
  );
  console.log(
    'UNKNOWN email + wrong password ->',
    JSON.stringify(unknown.split('\n').filter(Boolean).slice(-3)),
  );
  expect(unknown).toBe(known);
});

test('FR-1.8: a page reload keeps the session', async ({ browser }) => {
  const page = await signedInPage(browser, AN);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible({ timeout: 10000 });
  expect(await tokenOf(page)).toBeTruthy();
});

test('FR-1: a deep link while signed out lands somewhere sensible and comes back after sign in', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const cid = await groupWith(api, `qa-deeplink-${id}`, [BINH]);
  await api.post(`/conversations/${cid}/messages`, {
    kind: 'text',
    body: `deeplink-${id}`,
    clientMsgId: crypto.randomUUID(),
  });

  // A brand new browser context: signed out, opening the deep link cold.
  const fresh = await (await browser.newContext()).newPage();
  await fresh.goto(`/c/${cid}`);
  await fresh.waitForLoadState('networkidle');
  console.log('signed-out deep link URL:', fresh.url());
  const shell = await fresh.locator('body').innerText();
  writeFileSync(`${OUT}/deeplink-signed-out.txt`, shell);
  console.log('signed-out deep link screen:', JSON.stringify(shell.split('\n').filter(Boolean)));
  await expect(
    fresh.getByLabel('Password'),
    'a signed-out deep link must show the sign-in form',
  ).toBeVisible();

  await fresh.getByLabel('Email').fill(AN);
  await fresh.getByLabel('Password').fill(PASSWORD);
  await fresh.getByRole('button', { name: /sign in/i }).click();
  await expect(fresh.getByRole('button', { name: 'Sign out' })).toBeVisible({ timeout: 10000 });
  await fresh.waitForLoadState('networkidle');
  console.log('URL after signing in from the deep link:', fresh.url());
  // D-119 (Q-7): the history can paint just after networkidle; wait for the converged state.
  await expect
    .poll(async () => (await fresh.locator('body').innerText()).includes(`deeplink-${id}`), { timeout: 5000 })
    .toBe(true);
  const after = await fresh.locator('body').innerText();
  writeFileSync(`${OUT}/deeplink-after-signin.txt`, after);
  console.log('body after sign-in contains the message:', after.includes(`deeplink-${id}`));

  expect(fresh.url(), 'sign-in must return to the deep-linked page').toContain(`/c/${cid}`);
  expect(after, 'the deep-linked conversation must actually render').toContain(`deeplink-${id}`);
});

test('FR-1.9: every endpoint rejects a missing or invalid token', async ({ request }) => {
  const id = `00000000-0000-4000-8000-000000000001`;
  const endpoints: ['get' | 'post' | 'put' | 'patch' | 'delete', string][] = [
    ['get', '/me'],
    ['patch', '/me'],
    ['get', '/users?q=a'],
    ['get', '/contacts'],
    ['post', '/contacts'],
    ['delete', `/contacts/${id}`],
    ['get', '/conversations'],
    ['post', '/conversations'],
    ['get', `/conversations/${id}/messages`],
    ['post', `/conversations/${id}/messages`],
    ['patch', `/conversations/${id}`],
    ['patch', `/conversations/${id}/messages/${id}`],
    ['get', `/conversations/${id}/members`],
    ['post', `/conversations/${id}/members`],
    ['delete', `/conversations/${id}/members/${id}`],
    ['post', `/conversations/${id}/owner`],
    ['get', `/presence/${id}`],
    ['post', `/conversations/${id}/media/upload-url`],
    ['get', `/conversations/${id}/media/view-url?key=x`],
    ['put', `/conversations/${id}/messages/${id}/reactions`],
    ['delete', `/conversations/${id}/messages/${id}/reactions`],
    ['put', `/conversations/${id}/read`],
    ['get', '/analytics/messages-per-day?days=30'],
    ['get', '/analytics/dau?days=30'],
    ['get', '/analytics/by-kind?days=30'],
    ['get', '/analytics/reactions?days=30'],
    ['get', '/analytics/top-groups?limit=5'],
    ['get', '/analytics/registrations-per-day?from=2026-09-01&to=2026-09-27'],
  ];

  const bad: string[] = [];
  for (const [method, path] of endpoints) {
    for (const [label, headers] of [
      ['none', {}],
      ['garbage', { Authorization: 'Bearer not-a-jwt' }],
      ['empty', { Authorization: 'Bearer ' }],
      ['basic', { Authorization: 'Basic YWRtaW46YWRtaW4=' }],
    ] as const) {
      const r = await request.fetch(`/api/v1${path}`, { method: method.toUpperCase(), headers, data: {} });
      if (r.status() !== 401) bad.push(`${method.toUpperCase()} ${path} [${label}] -> ${r.status()}`);
    }
  }
  console.log('NON-401 responses:', JSON.stringify(bad, null, 2));
  expect(bad).toEqual([]);
});
