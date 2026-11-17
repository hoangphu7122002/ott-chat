import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { AN, BINH, apiFor, groupWith, runId, signedInPage, thread, tokenOf } from './support/fixtures';

/**
 * The chat thread's behaviour, through the real UI (UX slice: jump-to-latest,
 * unread divider, log semantics, drafts, attachment chips, timestamps).
 * Every test builds its own group keyed by `runId` (see `support/fixtures`).
 */

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * Local runs have no live push (the realtime Lambda is not part of `make dev`),
 * so catch-up is what delivers: `useSync` re-reads on the browser's `online`
 * event. On a deployed stack the socket delivers first and this is a no-op.
 */
async function deliver(page: Page, locator: Locator): Promise<void> {
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(locator).toBeAttached({ timeout: 1_500 });
  }).toPass({ timeout: 20_000 });
}

test('the message list is a log with a name, and each message says who and when to a screen reader', async ({
  browser,
  request,
}) => {
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const id = runId();
  const conversationId = await groupWith(api, `ux log ${id}`, ['binh']);
  await api.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: `hello ${id}`,
    clientMsgId: crypto.randomUUID(),
  });

  await an.goto(`/c/${conversationId}`);
  const log = an.getByRole('log', { name: 'Chat history' });
  await expect(log).toBeVisible();
  await expect(log.getByText(`hello ${id}`, { exact: true })).toBeVisible();
  // `sr-only` "You, 14:32" sits inside the message row ahead of the bubble.
  await expect(log.locator('[data-message="true"] .sr-only').first()).toHaveText(/^You, \d{2}:\d{2}$/);
  await an.context().close();
});

test('a draft survives leaving and coming back, and is gone once sent', async ({ browser, request }) => {
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const id = runId();
  const first = await groupWith(api, `ux draft A ${id}`, ['binh']);
  const second = await groupWith(api, `ux draft B ${id}`, ['binh']);

  await an.goto(`/c/${first}`);
  const box = an.getByPlaceholder('Message');
  await box.fill(`unsent ${id}`);

  await an.goto(`/c/${second}`);
  await expect(box).toHaveValue('');
  await box.fill(`other ${id}`);

  await an.goto(`/c/${first}`);
  await expect(box).toHaveValue(`unsent ${id}`);

  await box.press('Enter');
  await expect(thread(an).getByText(`unsent ${id}`, { exact: true })).toBeVisible();
  await expect(box).toHaveValue('');
  await an.reload();
  await expect(box).toHaveValue('');

  // The other conversation's draft was not touched by sending this one.
  await an.goto(`/c/${second}`);
  await expect(box).toHaveValue(`other ${id}`);
  await an.context().close();
});

test('a picked file waits as a chip that can be removed, and nothing is sent', async ({
  browser,
  request,
}) => {
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const id = runId();
  const conversationId = await groupWith(api, `ux chip ${id}`, ['binh']);

  await an.goto(`/c/${conversationId}`);
  const name = `chip-${id}.png`;
  await thread(an)
    .locator('input[type="file"]')
    .setInputFiles({ name, mimeType: 'image/png', buffer: PNG_1PX });

  const chips = an.getByRole('list', { name: 'Attached files' });
  await expect(chips.getByText(name)).toBeVisible();
  await an.getByRole('button', { name: `Remove ${name}` }).click();
  await expect(chips).toHaveCount(0);
  await expect(an.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();

  const { items } = (await api.get(`/conversations/${conversationId}/messages?limit=50`)) as {
    items: { kind: string }[];
  };
  expect(items.filter((message) => message.kind !== 'system')).toEqual([]);
  await an.context().close();
});

test('scrolled up, a new message raises the pill and an unread divider; the pill returns to the latest', async ({
  browser,
  request,
}) => {
  test.setTimeout(60_000);
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const id = runId();
  const conversationId = await groupWith(anApi, `ux pill ${id}`, ['binh']);
  for (let i = 0; i < 30; i += 1) {
    await anApi.post(`/conversations/${conversationId}/messages`, {
      kind: 'text',
      body: `row ${i} ${id}`,
      clientMsgId: crypto.randomUUID(),
    });
  }

  const binh = await signedInPage(browser, BINH);
  await binh.goto(`/c/${conversationId}`);
  const pane = binh.getByTestId('thread-scroll');
  await expect(thread(binh).getByText(`row 29 ${id}`, { exact: true })).toBeVisible();

  // At the bottom a new message just follows: no pill.
  await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: `follow ${id}`,
    clientMsgId: crypto.randomUUID(),
  });
  await deliver(binh, thread(binh).getByText(`follow ${id}`, { exact: true }));
  await expect(thread(binh).getByText(`follow ${id}`, { exact: true })).toBeInViewport();
  await expect(binh.getByTestId('jump-to-latest')).toHaveCount(0);

  // Scrolled up, it does not yank the reader; the pill counts instead.
  await pane.evaluate((el) => {
    el.scrollTop = 0;
  });
  await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: `away ${id}`,
    clientMsgId: crypto.randomUUID(),
  });
  const pill = binh.getByTestId('jump-to-latest');
  await deliver(binh, thread(binh).getByText(`away ${id}`, { exact: true }));
  await expect(pill).toBeVisible();
  await expect(pill).toHaveText('New messages ↓ (1)');
  await expect(binh.getByTestId('unread-divider')).toHaveCount(1);
  expect(await pane.evaluate((el) => el.scrollTop)).toBeLessThan(100);

  await pill.click();
  await expect(pill).toHaveCount(0);
  await expect(thread(binh).getByText(`away ${id}`, { exact: true })).toBeInViewport();

  await an.context().close();
  await binh.context().close();
});

test('a message inside a run shows its time on hover, with the full date in a tooltip', async ({
  browser,
  request,
}) => {
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const id = runId();
  const conversationId = await groupWith(api, `ux time ${id}`, ['binh']);
  for (const n of [1, 2, 3]) {
    await api.post(`/conversations/${conversationId}/messages`, {
      kind: 'text',
      body: `run ${n} ${id}`,
      clientMsgId: crypto.randomUUID(),
    });
  }

  await an.goto(`/c/${conversationId}`);
  const row = thread(an).locator('[data-message="true"]', { hasText: `run 1 ${id}` });
  await expect(row).toBeVisible();
  const chip = row.locator('time');
  await expect(chip).toHaveCSS('opacity', '0');
  await row.hover();
  await expect(chip).toHaveCSS('opacity', '1');
  await expect(row).toHaveAttribute('title', /\d{4}/);
  await an.context().close();
});
