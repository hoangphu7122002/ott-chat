import { expect, test } from '@playwright/test';
import { vi } from '@web/shared/i18n/vi';
import {
  AN,
  apiFor,
  groupWith,
  history,
  messageIn,
  runId,
  PASSWORD,
  signedInPage,
  thread,
  tokenOf,
} from './support/fixtures';

/**
 * FR-5.7 — reply to a specific message, **through the real wire and the real
 * store**: the client names the original with `replyToMessageId`, the chat
 * service validates it and answers with the quoted block's data, and the thread
 * draws it and jumps to the original on a click.
 *
 * Needs the local stack up, mocks off, same as `chat-flow.spec.ts`.
 */

const newClientMsgId = (): string => crypto.randomUUID();

interface ReplyMessage {
  readonly id: string;
  readonly seq: number;
  readonly body: string;
  readonly replyTo?: {
    readonly messageId: string;
    readonly original: { readonly preview: string; readonly seq: number } | null;
  };
}

test('reply: the quote bar, the quoted block, Escape, and a click that jumps to an original that is not loaded', async ({
  browser,
}) => {
  const page = await signedInPage(browser, AN);
  const api = apiFor(page.request, await tokenOf(page));
  const id = runId();
  const conversationId = await groupWith(api, `fr57 reply ${id}`, ['binh']);
  const original = `original ${id}`;
  const answer = `answer ${id}`;

  await test.step('send the message that will be answered', async () => {
    await page.goto(`/c/${conversationId}`);
    await page.getByPlaceholder('Message').fill(original);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(messageIn(page, original)).toBeVisible();
    await expect(thread(page).getByText('Sending…')).toHaveCount(0);
  });

  await test.step('Reply puts a quote bar above the composer; the cross cancels it, and so does Escape', async () => {
    const reply = thread(page).getByRole('button', { name: 'Reply to message' }).last();
    await reply.click();
    await expect(page.getByText('Replying to You')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel reply' }).click();
    await expect(page.getByText('Replying to You')).toHaveCount(0);

    await reply.click();
    await expect(page.getByText('Replying to You')).toBeVisible();
    // Focus moved to the composer, so Escape reaches it with nothing clicked.
    await expect(page.getByPlaceholder('Message')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Replying to You')).toHaveCount(0);
  });

  await test.step('reply for real: the sent message carries a quoted block, and the bar is gone', async () => {
    await thread(page).getByRole('button', { name: 'Reply to message' }).last().click();
    await page.getByPlaceholder('Message').fill(answer);
    await page.getByRole('button', { name: 'Send' }).click();

    const jump = thread(page).getByRole('button', { name: /Go to the original message from You/ });
    await expect(jump).toBeVisible();
    await expect(jump.getByText(original)).toBeVisible();
    await expect(page.getByText('Replying to You')).toHaveCount(0);
    // The original's own bubble and the quote of it: the text now appears twice.
    await expect(thread(page).getByText(original, { exact: true })).toHaveCount(2);
  });

  const sent = (await history(api, conversationId)) as ReplyMessage[];
  const originalMessage = sent.find((message) => message.body === original);
  const answerMessage = sent.find((message) => message.body === answer);

  await test.step('the stored reply points at the original, and the server resolves its preview', async () => {
    expect(originalMessage).toBeDefined();
    expect(answerMessage?.replyTo?.messageId).toBe(originalMessage?.id);
    expect(answerMessage?.replyTo?.original?.preview).toBe(original);
  });

  await test.step('a reply to a message of another conversation, or to nothing, is refused', async () => {
    const other = await groupWith(api, `fr57 other ${id}`, []);
    const foreign = await api.status('post', `/conversations/${other}/messages`, {
      kind: 'text',
      body: 'x',
      clientMsgId: newClientMsgId(),
      replyToMessageId: originalMessage?.id,
    });
    expect(foreign).toBe(400);
    const missing = await api.status('post', `/conversations/${conversationId}/messages`, {
      kind: 'text',
      body: 'x',
      clientMsgId: newClientMsgId(),
      replyToMessageId: crypto.randomUUID(),
    });
    expect(missing).toBe(404);
  });

  await test.step('push the original out of the loaded window, then reply to it from the API', async () => {
    for (let index = 0; index < 55; index += 1) {
      await api.post(`/conversations/${conversationId}/messages`, {
        kind: 'text',
        body: `filler ${index} ${id}`,
        clientMsgId: newClientMsgId(),
      });
    }
    await api.post(`/conversations/${conversationId}/messages`, {
      kind: 'text',
      body: `late reply ${id}`,
      clientMsgId: newClientMsgId(),
      replyToMessageId: originalMessage?.id,
    });
  });

  // A second browser context: the first one cached the whole thread (the app
  // keeps messages offline), and a reload there would show the original from
  // cache. A fresh sign-in loads only the newest page, as a new device would.
  const fresh = await signedInPage(browser, AN);
  await test.step('on a fresh device the original is older than the first page', async () => {
    await fresh.goto(`/c/${conversationId}`);
    await expect(messageIn(fresh, `late reply ${id}`)).toBeVisible();
    // 55 fillers and a reply after the original: it is not in the page that loaded.
    await expect(thread(fresh).getByText(original, { exact: true })).toHaveCount(1); // the quote only
  });

  await test.step('the quote still shows the original (the server sent it), and clicking it loads and shows the original', async () => {
    const jump = thread(fresh)
      .getByRole('button', { name: /Go to the original message from/ })
      .last();
    await expect(jump.getByText(original)).toBeVisible();
    const seq = originalMessage?.seq;
    expect(seq).toBeDefined();
    await expect(thread(fresh).locator(`[data-seq="${seq}"]`)).toHaveCount(0);

    await jump.click();

    const row = thread(fresh).locator(`[data-seq="${seq}"]`);
    await expect(row).toBeVisible();
    await expect(row).toBeInViewport();
  });
});

test('reply in Vietnamese: the action, the bar and the quote are translated', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'vi-VN' });
  const page = await context.newPage();
  // `signIn` in the fixtures asks for English labels; this is the Vietnamese form of it (see i18n.spec.ts).
  await page.goto('/');
  await page.getByRole('button', { name: vi['auth.usePasswordInstead'] }).click();
  await page.getByLabel(vi['auth.email']).fill(AN);
  await page.getByLabel(vi['auth.password']).fill(PASSWORD);
  await page.getByRole('button', { name: vi['auth.signIn'], exact: true }).click();
  await expect(page.getByRole('complementary', { name: vi['list.landmark'] })).toBeVisible();

  const api = apiFor(page.request, await tokenOf(page));
  const id = runId();
  const conversationId = await groupWith(api, `fr57 vi ${id}`, ['binh']);
  const original = `gốc ${id}`;
  const threadVi = page.getByRole('region', { name: vi['thread.landmark'] });

  await page.goto(`/c/${conversationId}`);
  await page.getByPlaceholder(vi['composer.placeholder']).fill(original);
  await page.getByRole('button', { name: vi['composer.send'] }).click();
  await expect(threadVi.getByText(original, { exact: true })).toBeVisible();

  await threadVi.getByRole('button', { name: vi['reply.actionLabel'] }).last().click();
  const replyingToYou = vi['reply.replyingTo'].replace('{name}', vi['reply.you']);
  await expect(page.getByText(replyingToYou)).toBeVisible();
  await page.getByRole('button', { name: vi['reply.cancel'] }).click();
  await expect(page.getByText(replyingToYou)).toHaveCount(0);
  await context.close();
});
