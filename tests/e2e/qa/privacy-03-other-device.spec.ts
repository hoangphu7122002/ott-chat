import { test, expect } from '@playwright/test';
import { conversationList, messageIn } from '@e2e/support/fixtures';
import { worldFor, signInUi, signOutUi } from '@e2e/qa/privacy-support';
import { conversationNamed } from '@e2e/qa/ui-support';

/** Q-3 / FR-9.1: sign-out ends this device only. Fresh user — never a seeded one. */

const SUPABASE = 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

test('P6 sign out on device 1; device 2 stays signed in, can refresh and send', async ({
  browser,
  request,
}) => {
  const a = await worldFor(request, 'dev');
  const d1 = await (await browser.newContext()).newPage();
  const d2 = await (await browser.newContext()).newPage();
  await d1.goto('/');
  await signInUi(d1, a.email);
  await d2.goto('/');
  await signInUi(d2, a.email);
  await expect(conversationNamed(d2, a.groupName)).toBeVisible();

  const logoutUrls: string[] = [];
  d1.on('request', (r) => {
    if (r.url().includes('/auth/v1/logout')) logoutUrls.push(r.url());
  });
  await signOutUi(d1);
  await d1.waitForTimeout(1000);
  console.log('logout requests:', logoutUrls);

  // device 2's refresh token must still work
  const sb = await d2.evaluate(() => localStorage.getItem('sb-127-auth-token'));
  const refreshToken = (JSON.parse(sb!) as { refresh_token: string }).refresh_token;
  const r = await request.post(`${SUPABASE}/auth/v1/token?grant_type=refresh_token`, {
    headers: { apikey: ANON, 'content-type': 'application/json' },
    data: { refresh_token: refreshToken },
  });
  console.log('device 2 refresh status', r.status());

  await d2.reload();
  // Readiness is the shell's list landmark, not `Sign out` — that button now
  // exists only on `/profile` (T24, `sweep-support.ts`).
  await expect(conversationList(d2)).toBeVisible();
  await conversationNamed(d2, a.groupName).click();
  const body = `PRIVDEV2 still here ${Date.now()}`;
  await d2.getByPlaceholder('Message').fill(body);
  await d2.getByPlaceholder('Message').press('Enter');
  await expect(messageIn(d2, body)).toBeVisible();
  await d2.reload();
  await expect(messageIn(d2, body)).toBeVisible();
  expect(
    logoutUrls.every((u) => !u.includes('scope=global')),
    'logout is global',
  ).toBe(true);
  expect(r.status(), 'device 2 refresh token revoked by device 1 sign-out').toBe(200);
});
