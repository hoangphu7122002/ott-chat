import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { apiFor, groupWith, runId, signedInPage, tokenOf, AN, BINH } from '@e2e/support/fixtures';

function bubble(page: Page, text: string) {
  return page.locator('div.max-w-xs', { hasText: text }).last();
}
function chipsOf(page: Page, text: string) {
  return bubble(page, text).locator('span.rounded-full');
}

test('FR-5.5 · exact lifetime of the optimistic chip after a UI tap', async ({ browser, request }) => {
  test.setTimeout(120000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-flicker-${id}`, [BINH]);
  const text = `flicker-${id}`;
  await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: text,
    clientMsgId: crypto.randomUUID(),
  });

  const wire: string[] = [];
  an.on('requestfinished', async (req) => {
    if (!/\/reactions$/.test(new URL(req.url()).pathname)) return;
    const res = await req.response();
    wire.push(
      `${req.method()} ${req.postData() ?? ''} -> ${res?.status()} ${(await res?.text().catch(() => '')) ?? ''}`,
    );
  });

  await an.goto(`/c/${conversationId}`);
  await expect(bubble(an, text)).toBeVisible({ timeout: 20000 });

  const t0 = Date.now();
  await bubble(an, text).locator('button[aria-label="react heart"]').click();

  const samples: string[] = [];
  for (let i = 0; i < 60; i++) {
    const n = await chipsOf(an, text).count();
    samples.push(`${Date.now() - t0}ms:${n}`);
    if (i > 5 && n === 0 && samples.some((s) => s.endsWith(':1'))) break;
    await an.waitForTimeout(50);
  }

  console.log('[FLICKER] chip count over time:', samples.join(' '));
  await an.waitForTimeout(1000);

  console.log('[FLICKER] reaction wire traffic:', JSON.stringify(wire, null, 1));

  console.log('[FLICKER] final chip count:', await chipsOf(an, text).count());

  await an.context().close();
});

test('baseline · does a brand new message reach an already-open second browser live', async ({
  browser,
  request,
}) => {
  test.setTimeout(120000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anToken = await tokenOf(an);
  const anApi = apiFor(request, anToken);
  const conversationId = await groupWith(anApi, `qa-baseline-${id}`, [BINH]);
  await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: `seed-${id}`,
    clientMsgId: crypto.randomUUID(),
  });

  const binh = await signedInPage(browser, BINH);
  await binh.goto(`/c/${conversationId}`);
  await expect(bubble(binh, `seed-${id}`)).toBeVisible({ timeout: 20000 });

  const later = `later-${id}`;
  const t0 = Date.now();
  await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: later,
    clientMsgId: crypto.randomUUID(),
  });
  let ms = -1;
  try {
    await expect(bubble(binh, later)).toBeVisible({ timeout: 25000 });
    ms = Date.now() - t0;
  } catch {
    ms = -1;
  }

  console.log(`[BASELINE] a new message reached an open second browser in ${ms}ms (-1 = never within 25s)`);

  await an.context().close();
  await binh.context().close();
});
