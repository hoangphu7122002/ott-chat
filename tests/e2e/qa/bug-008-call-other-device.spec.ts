import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { befriend, directOf, openAs, person } from './bug-support';

/**
 * QA bug sheet — BUG-008: the same account is signed in on two webs (two browser
 * contexts); someone calls it; both ring; one answers; the other must stop ringing.
 *
 * Needs the dev server's chat socket (the default; `DEV_WS=0` turns it off) and
 * Chromium's fake camera/microphone, exactly like `tests/e2e/calls.spec.ts`.
 */

test.use({
  launchOptions: {
    args: [
      '--lang=en-US',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
  },
});

const MEDIA = { permissions: ['camera', 'microphone'] };
const incoming = (page: Page) => page.getByTestId('incoming-call');
const callScreen = (page: Page) => page.getByTestId('call-screen');

/** The call buttons enable once the page's chat socket is open — dialling or ringing before that is a race in the test. */
async function ready(page: Page, conversationId: string): Promise<void> {
  await page.goto(`/c/${conversationId}`);
  await expect(page.getByTestId('call-video')).toBeVisible();
  await expect(page.getByTestId('call-video')).not.toHaveAttribute('aria-disabled', 'true', {
    timeout: 15_000,
  });
}

test('[BUG-008] answering on web 1 stops the ringing on web 2 (same user, two browsers)', async ({
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const a = await person(request, 'b8a');
  const b = await person(request, 'b8b');
  await befriend(a, b);
  const conversationId = await directOf(b, a);

  const web1 = (await openAs(browser, a.email, MEDIA)).page;
  const web2 = (await openAs(browser, a.email, MEDIA)).page;
  const caller = (await openAs(browser, b.email, MEDIA)).page;
  await ready(web1, conversationId);
  await ready(web2, conversationId);
  await ready(caller, conversationId);

  await caller.getByTestId('call-video').click();

  // Both of A's browsers ring (the bug sheet's precondition, and the current behaviour).
  await expect(incoming(web1)).toBeVisible({ timeout: 15_000 });
  await expect(incoming(web2)).toBeVisible({ timeout: 15_000 });

  await web1.getByTestId('incoming-call-accept').click();
  await expect(callScreen(web1)).toBeVisible();
  await expect(callScreen(web1)).toHaveAttribute('data-phase', 'connected', { timeout: 30_000 });

  // Expected: web 2 is told "answered elsewhere" — the ring stops, the dialog closes, no Accept left.
  await expect(incoming(web2), 'web 2 must stop ringing once web 1 answered').toBeHidden({
    timeout: 10_000,
  });
  await expect(web2.getByTestId('incoming-call-accept')).toHaveCount(0);
});
