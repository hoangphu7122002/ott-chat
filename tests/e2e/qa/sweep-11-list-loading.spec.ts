import { test, expect } from '@playwright/test';
import { register, signInAs, apiFor, direct, send } from './sweep-support';
import { screenText } from './ui-support';

test('W-15 list never claims "No conversations yet" while loading (slow API)', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'ldA');
  const b = await register(request, 'ldB');
  const conv = await direct(apiFor(request, b.token), a.id);
  await send(apiFor(request, b.token), conv, 'hello');
  const page = await signInAs(browser, a.email, errors);
  await page.route('**/api/v1/conversations', async (route) => {
    await new Promise((r) => setTimeout(r, 2000));
    await route.continue();
  });
  const seen: string[] = [];
  await page.goto('/');
  for (let i = 0; i < 10; i++) {
    seen.push((await screenText(page)).replace(/\s+/g, ' '));
    await page.waitForTimeout(300);
  }
  // also a user with genuinely zero conversations still gets the empty state
  const e = await register(request, 'ldEmpty');
  const pageE = await signInAs(browser, e.email, errors);
  await expect(pageE.getByText('No conversations yet.')).toBeVisible();
  console.log('frames:', [...new Set(seen)]);
  console.log('console errors:', [...new Set(errors)]);
  expect(seen.some((t) => /No conversations yet/.test(t))).toBe(false);
  expect(seen.some((t) => /Loading conversations/.test(t))).toBe(true);
  expect(seen.at(-1)).toMatch(/\b1\b/);
});
