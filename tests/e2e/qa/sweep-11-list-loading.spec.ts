import { test, expect } from '@playwright/test';
import { register, signInAs, apiFor, direct, send, watchConsole, PASSWORD } from './sweep-support';
import { screenText } from './ui-support';
import { showPasswordForm } from '@e2e/support/fixtures';

test('W-15 list never claims "No conversations yet" while loading (slow API)', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'ldA');
  const b = await register(request, 'ldB');
  const conv = await direct(apiFor(request, b.token), a.id);
  await send(apiFor(request, b.token), conv, 'hello');
  // ### The slow load has to be a *first* load now (T30)
  //
  // This signed in, then held `GET /conversations` for 2s over a **reload**,
  // and asserted the spinner was among the sampled frames. Release #10 made
  // that a coin flip: once the list has been written through to IndexedDB, a
  // reload paints it from the cache and "Loading conversations…" correctly
  // never appears (D-119 item 1 — the whole point of the release). Measured at
  // five workers, `--repeat-each=10`: 3 runs in 10 sampled one single frame,
  // the answered list, and failed on the spinner assertion while the app did
  // exactly what release #10 requires. Whether the spinner showed came down to
  // whether the 300ms write-through debounce had landed before the reload.
  //
  // So the slow API now sits in front of the **first** load, in a context with
  // nothing cached — which is the situation W-15 describes ("while loading").
  // Every assertion below is unchanged; only the moment they look at is.
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  watchConsole(page, errors);
  await page.route('**/api/v1/conversations', async (route) => {
    await new Promise((r) => setTimeout(r, 2000));
    await route.continue();
  });
  const seen: string[] = [];
  await page.goto('/');
  await showPasswordForm(page);
  await page.getByLabel('Email').fill(a.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  // Twenty frames at 300ms against a 2s delay: long enough that the *last*
  // frame is the answered list, not still the spinner, with room for the up to
  // `OPEN_STORAGE_DEADLINE_MS` (1s) `ClientStorageProvider` spends rendering
  // nothing while it opens this user's cache (D-119, T2 — T29 widened this).
  for (let i = 0; i < 20; i++) {
    seen.push((await screenText(page)).replace(/\s+/g, ' '));
    await page.waitForTimeout(300);
  }
  // also a user with genuinely zero conversations still gets the empty state
  const e = await register(request, 'ldEmpty');
  const pageE = await signInAs(browser, e.email, errors);
  await expect(pageE.getByText('No conversations yet.')).toBeVisible();
  await ctx.close();
  console.log('frames:', [...new Set(seen)]);
  console.log('console errors:', [...new Set(errors)]);
  expect(seen.some((t) => /No conversations yet/.test(t))).toBe(false);
  expect(seen.some((t) => /Loading conversations/.test(t))).toBe(true);
  expect(seen.at(-1)).toMatch(/\b1\b/);
});
