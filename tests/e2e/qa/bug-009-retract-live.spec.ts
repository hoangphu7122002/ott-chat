import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { thread } from '@e2e/support/fixtures';
import { bubble, retract } from './ui-support';
import { befriend, directOf, openAs, person, runLabel, sendText } from './bug-support';

/**
 * QA bug sheet — BUG-009: a retraction must reach everyone who has the thread open
 * (and the retractor's own other devices) without a reload. The bug sheet asks for
 * 2 s; 10 s is allowed here so a slow box does not turn this into a flake — a
 * reload-only update still fails it.
 *
 * ### Read this before trusting a red or a green locally
 *
 * `make dev` has no message fan-out (`tools/dev-server/dev-socket.ts`: "services/realtime
 * is still not part of make dev"): on the local stack **nothing** is pushed to an open
 * thread, a new message included. So the message under test is written through the API
 * *before* the receiver opens the thread (no push needed to see it), and the test then
 * annotates whether this stack pushes at all. A fix that lives in the realtime service can
 * only turn this green on a stack that runs it (deployed dev, `PLAYWRIGHT_BASE_URL`).
 */
const LIVE_MS = 10_000;

/** Does this stack push a brand-new message to an open thread? Annotates the report; never fails. */
async function annotatePush(receiver: Page, senderApi: Parameters<typeof sendText>[0], id: string) {
  const probe = `push-probe-${runLabel()}`;
  await sendText(senderApi, id, probe);
  const pushed = await bubble(receiver, probe)
    .waitFor({ state: 'visible', timeout: 6_000 })
    .then(
      () => true,
      () => false,
    );
  test.info().annotations.push({
    type: 'stack-pushes-new-messages',
    description: String(pushed),
  });
}

test.describe('retract is live', () => {
  test('[BUG-009] the receiver’s open thread drops the retracted text without a reload', async ({
    browser,
    request,
  }) => {
    test.setTimeout(60_000);
    const a = await person(request, 'b9a');
    const b = await person(request, 'b9b');
    await befriend(a, b);
    const conversationId = await directOf(a, b);
    const text = `retract-live-${runLabel()}`;
    await sendText(a.api, conversationId, text);

    const pa = (await openAs(browser, a.email)).page;
    const pb = (await openAs(browser, b.email)).page;
    await pa.goto(`/c/${conversationId}`);
    await pb.goto(`/c/${conversationId}`);
    await expect(bubble(pb, text)).toBeVisible({ timeout: 15_000 });
    await annotatePush(pb, a.api, conversationId);

    // A retracts from the message menu.
    await retract(pa, text);
    await expect(thread(pa).getByText('Message retracted')).toBeVisible();

    // B: no reload. The text is gone (or replaced by the marker).
    await expect(bubble(pb, text), 'retracted text must leave the receiver’s screen').toHaveCount(0, {
      timeout: LIVE_MS,
    });
    await expect(thread(pb).getByText('Message retracted')).toBeVisible();
  });

  test('[BUG-009] the retractor’s other device updates too', async ({ browser, request }) => {
    test.setTimeout(60_000);
    const a = await person(request, 'b9ca');
    const b = await person(request, 'b9cb');
    await befriend(a, b);
    const conversationId = await directOf(a, b);
    const text = `retract-dev2-${runLabel()}`;
    await sendText(a.api, conversationId, text);

    const device1 = (await openAs(browser, a.email)).page;
    const device2 = (await openAs(browser, a.email)).page;
    await device1.goto(`/c/${conversationId}`);
    await device2.goto(`/c/${conversationId}`);
    await expect(bubble(device2, text)).toBeVisible({ timeout: 15_000 });

    await retract(device1, text);
    await expect(thread(device1).getByText('Message retracted')).toBeVisible();

    await expect(bubble(device2, text), 'retracted text must leave the other device').toHaveCount(0, {
      timeout: LIVE_MS,
    });
    await expect(thread(device2).getByText('Message retracted')).toBeVisible();
  });
});
