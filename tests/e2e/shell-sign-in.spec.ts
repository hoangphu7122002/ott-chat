import { expect, test } from '@playwright/test';
import { AN, conversationList, signIn } from './support/fixtures';

/**
 * T11 — the gate on the gate.
 *
 * `support/fixtures.ts`'s `signIn` is the first line of every other spec in
 * this suite, so when it stopped resolving the whole browser gate went red at
 * once and stayed red for a redesign: `@smoke` never reached its first
 * assertion, and the failure read as "element not found" rather than as
 * "the fixture is broken". Nothing was watching the thing everything depended
 * on.
 *
 * This is that watch, and it is deliberately the cheapest test in the suite —
 * it asserts nothing about chat. If it fails, the fixture's readiness signal
 * moved; if it passes and a feature spec fails, the failure is the feature's.
 * Telling those two apart was the expensive part of T11.
 *
 * ### Why 390 and 1440 specifically
 *
 * They are the two widths where the shell is a *different* shell (T1): below
 * 768px one pane plus a bottom tab bar, at 768px and up an icon rail plus two
 * panes. `Sign out` broke because it was only reachable in one of them — a
 * width-dependent selector passing at the default 1280 viewport and hanging on
 * a phone. Any future readiness signal has to clear both, and 390 (iPhone 14/15
 * CSS width) and 1440 are the same two the rest of the redesign was checked at.
 */

const WIDTHS = [
  { name: '390 — one pane, bottom tab bar', width: 390, height: 844 },
  { name: '1440 — icon rail, two panes', width: 1440, height: 900 },
] as const;

for (const { name, width, height } of WIDTHS) {
  test(`the shared sign-in fixture resolves at ${name}`, async ({ browser }) => {
    const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
    try {
      await signIn(page, AN);

      // Signed in: the shell replaced the sign-in form.
      await expect(page.getByLabel('Password')).toHaveCount(0);
      // Ready: the landmark `signIn` waits on is genuinely on screen at this
      // width, not merely in the DOM behind a `hidden`.
      await expect(conversationList(page)).toBeVisible();
      // And the token `tokenOf` hands to `apiFor` is there — the other half of
      // what the rest of the suite assumes "signed in" bought it.
      await expect
        .poll(() => page.evaluate(() => window.localStorage.getItem('ott.auth.token')))
        .not.toBeNull();
    } finally {
      await page.context().close();
    }
  });
}
