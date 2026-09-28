import { test, expect } from '@playwright/test';
import { register, signInAs, watchConsole, apiFor, direct, send, runId, PASSWORD } from './sweep-support';

test('deep links + reload on every route; bad ids; unknown route', async ({ browser, request }) => {
  const errors: string[] = [];
  const a = await register(request, 'rtA');
  const b = await register(request, 'rtB');
  const conv = await direct(apiFor(request, a.token), b.id);
  const body = `deep ${runId()}`;
  await send(apiFor(request, a.token), conv, body);
  const page = await signInAs(browser, a.email, errors);
  const results: Record<string, string> = {};
  for (const path of ['/', '/contacts', '/profile', '/statistics', `/c/${conv}`]) {
    await page.goto(path);
    await page.reload();
    await page.waitForTimeout(2000);
    const text = (
      await page
        .locator('main')
        .innerText()
        .catch(() => '<no main>')
    ).replace(/\s+/g, ' ');
    const alerts = await page.getByRole('alert').allInnerTexts();
    results[path] =
      `url=${new URL(page.url()).pathname} alerts=${JSON.stringify(alerts)} text=${text.slice(0, 120)}`;
  }
  const bad: Record<string, string> = {};
  for (const path of ['/c/00000000-0000-0000-0000-000000000000', '/c/not-a-uuid', '/nope/nothing']) {
    await page.goto(path);
    await page.waitForTimeout(2000);
    const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    bad[path] = text.slice(0, 200);
  }
  console.log(JSON.stringify(results, null, 1));
  console.log('BAD', JSON.stringify(bad, null, 1));
  console.log('console errors:', [...new Set(errors)]);
  expect(results[`/c/${conv}`]).toContain(body);
  for (const p of ['/', '/contacts', '/profile']) expect(results[p], p).toContain('alerts=[]');
  expect(bad['/c/00000000-0000-0000-0000-000000000000'], 'non-member/unknown conv should say so').toMatch(
    /not found|no such|not a member|forbidden|access|could not|error/i,
  );
  expect(bad['/c/not-a-uuid'], 'malformed conv id should say so').toMatch(
    /not found|no such|not a member|invalid|could not|error|does not exist/i,
  );
  expect(bad['/nope/nothing'], 'unknown route should show a not-found page').toMatch(/not found|404/i);
});

test('signed-out deep link to a conversation lands there after sign-in', async ({ browser, request }) => {
  const errors: string[] = [];
  const a = await register(request, 'dlA');
  const b = await register(request, 'dlB');
  const conv = await direct(apiFor(request, a.token), b.id);
  const body = `dl ${runId()}`;
  await send(apiFor(request, a.token), conv, body);
  const page = await (await browser.newContext()).newPage();
  watchConsole(page, errors);
  await page.goto(`/c/${conv}`);
  await page.getByLabel('Email').fill(a.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.waitForTimeout(1500);
  console.log('url after sign-in:', page.url());
  console.log('console errors:', [...new Set(errors)]);
  await expect(page.getByText(body)).toBeVisible();
});

test('empty states for a brand-new user', async ({ browser, request }) => {
  const errors: string[] = [];
  const a = await register(request, 'empty');
  const page = await signInAs(browser, a.email, errors);
  const out: Record<string, string> = {};
  for (const path of ['/', '/contacts']) {
    await page.goto(path);
    await page.waitForTimeout(1500);
    out[path] = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  }
  console.log(JSON.stringify(out));
  console.log('console errors:', [...new Set(errors)]);
  expect(out['/']).toContain('No conversations yet');
  expect(out['/contacts']).toContain('No contacts yet');
  expect(errors.filter((e) => !/WebSocket/.test(e))).toEqual([]);
});
