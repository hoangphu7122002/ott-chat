import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { runId, signIn } from '@e2e/support/fixtures';
import { MEDIA } from '@e2e/qa/ui-support';
import {
  clearMyActivityRows,
  freshUser,
  getMyActivity,
  gotoMine,
  reactTo,
  sendImageViaUi,
  sendTexts,
  seedMyActivityRow,
  waitForMyActivity,
} from '@e2e/qa/r12-me-support';

/**
 * Plan §2 item 1 — "A user who sends N messages (including k images) and
 * gives r reactions today sees exactly those numbers on `/statistics/me`,
 * after the analytics consumer runs. A second user's activity never shows
 * up in the first user's figures."
 *
 * The local stack has no working analytics consumer (ENV-2 —
 * `r12-me-support.ts`'s doc comment on `seedMyActivityRow` has the
 * measurement), so the exact-numbers half is proved against a row seeded
 * directly into `analytics.daily_user_activity` — the same workaround
 * `stats-06-topgroups.spec.ts` already uses for the system-wide table. Real
 * sends still happen too (`sendTexts`/`reactTo`), so a stack that *does* run
 * the consumer gets the true end-to-end proof; here that part is a
 * diagnostic, not a blocking assertion.
 */

const OUT = tmpdir();

test('D-124: exact figures — N texts + k images, r reactions, today; a second user never bleeds in', async ({
  browser,
  request,
}) => {
  test.setTimeout(60000);
  const id = runId();
  const a = await freshUser(request, `a${id}`);
  const b = await freshUser(request, `b${id}`);

  const N_TEXT = 3;
  const R = 2;
  const K_IMAGE = MEDIA ? 1 : 0;

  // Real activity, for the diagnostic end-to-end check below.
  const textIds = await sendTexts(a, N_TEXT, id);
  await reactTo(a, textIds.slice(0, R), 'heart');
  if (MEDIA) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await signIn(page, a.email);
    await sendImageViaUi(page, a.conversationId, id);
    await ctx.close();
  } else {
    test.info().annotations.push({
      type: 'not-asserted',
      description:
        'k images: media routes need MEDIA_BUCKET/MEDIA_CDN_DOMAIN/MEDIA_KEY_PAIR_ID/MEDIA_PRIVATE_KEY, absent locally (ADR-004). Set E2E_MEDIA=1 to cover the image half of N+k with a real upload.',
    });
  }
  const bIds = await sendTexts(b, 5, `other-${id}`);
  await reactTo(b, bIds, 'like');

  // Diagnostic only: does the real pipeline settle here? (ENV-2: expected "no".)
  const settled = await getMyActivity(a.api).then(
    (act) => act.totals.messagesSent === N_TEXT + K_IMAGE,
    () => false,
  );
  await new Promise((r) => setTimeout(r, 3000));
  const afterWait = await getMyActivity(a.api);
  console.log(
    'diagnostic — did the real consumer settle A’s figures within 3s?',
    settled || afterWait.totals.messagesSent === N_TEXT + K_IMAGE,
    JSON.stringify(afterWait),
  );

  // Ground truth: seed the row S1's reader is judged against (ENV-2 workaround).
  const expectedMessages = N_TEXT + K_IMAGE;
  try {
    seedMyActivityRow(a.id, {
      messagesSent: expectedMessages,
      textCount: N_TEXT,
      imageCount: K_IMAGE,
      reactionsGiven: R,
    });
    seedMyActivityRow(b.id, { messagesSent: 5, textCount: 5, reactionsGiven: 5 });

    const a1 = await waitForMyActivity(a.api, (act) => act.totals.messagesSent === expectedMessages, {
      label: 'A messagesSent (seeded)',
    });
    console.log('A /analytics/me once seeded:', JSON.stringify(a1));
    writeFileSync(`${OUT}/r12-me-a-activity.json`, JSON.stringify(a1, null, 2));

    expect(a1.totals.messagesSent, 'A: messages = N + k').toBe(expectedMessages);
    expect(a1.totals.reactionsGiven, 'A: reactions = r').toBe(R);
    expect(a1.totals.activeDays, 'A: at least 1 active day (today)').toBeGreaterThanOrEqual(1);

    const textKind = a1.kinds.find((k2) => k2.kind === 'text');
    const reactionKind = a1.kinds.find((k2) => k2.kind === 'reaction');
    console.log('A by-kind split:', JSON.stringify(a1.kinds));
    expect(textKind?.count, 'by-kind: text count').toBe(N_TEXT);
    expect(reactionKind?.count, 'by-kind: reaction count (== reactionsGiven, per the contract doc)').toBe(R);
    if (MEDIA) {
      const imageKind = a1.kinds.find((k2) => k2.kind === 'image');
      expect(imageKind?.count, 'by-kind: image count').toBe(K_IMAGE);
    }

    // B's figures must be exactly B's, never A's numbers leaking in either direction.
    const b1 = await waitForMyActivity(b.api, (act) => act.totals.messagesSent === 5, {
      label: 'B messagesSent (seeded)',
    });
    console.log('B /analytics/me:', JSON.stringify(b1));
    expect(b1.totals.messagesSent, 'B: 5 messages, not A’s').toBe(5);
    expect(b1.totals.reactionsGiven, 'B: 5 reactions, not A’s r').toBe(5);
    expect(b1.totals.messagesSent, 'A and B totals must differ').not.toBe(a1.totals.messagesSent);

    // Now the rendered page.
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const calls: string[] = [];
    page.on('response', (r) => {
      if (r.url().includes('/api/v1/analytics')) calls.push(`${r.status()} ${r.url()}`);
    });
    await signIn(page, a.email);
    await gotoMine(page);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.waitForTimeout(1500);
    const body = await page.locator('body').innerText();
    writeFileSync(`${OUT}/r12-me-page.txt`, body);
    console.log('/statistics/me analytics calls:', calls.join('\n'));
    console.log('/statistics/me body:', JSON.stringify(body.slice(0, 800)));
    await page.screenshot({ path: `${OUT}/r12-me-page.png`, fullPage: true });

    expect(body, `the page must show messagesSent=${expectedMessages}`).toContain(String(expectedMessages));
    expect(body, `the page must show reactionsGiven=${R}`).toContain(String(R));
    await ctx.close();
  } finally {
    clearMyActivityRows([a.id, b.id]);
  }
});
