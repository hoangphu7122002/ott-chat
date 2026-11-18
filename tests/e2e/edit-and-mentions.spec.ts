import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  AN,
  BINH,
  apiFor,
  conversationRows,
  findUser,
  groupWith,
  history,
  messageIn,
  runId,
  signIn,
  signedInPage,
  thread,
  tokenOf,
} from './support/fixtures';
import { contextFor, VIEWPORTS } from './support/responsive';
import type { Viewport } from './support/responsive';

/**
 * Edit a message you sent (FR-5.12) and @mention members of a group (FR-5.13),
 * through the real client, the real wire and the real database.
 *
 * Every assertion about what was **stored** reads it back from the API, not from
 * the optimistic store (the lesson of T9, F-16).
 *
 * Needs the local stack up and mocks off, like `chat-flow.spec.ts`. Two things
 * `make dev` does not have, and so what this cannot show:
 *
 * - **No live push.** The dev server has no event bus, so "the other member's
 *   open thread changes" is proven through `/sync` (the visibility trigger), the
 *   path an offline client uses. The socket frame is covered by `realtime`'s
 *   unit tests.
 * - **No notification consumer.** The `mention` notification row is covered by
 *   `notification`'s unit and integration tests; here the *list marker* is what
 *   is observed, since that is chat's own read.
 *
 * `E2E_SHOTS_DIR`, when set, makes the responsive test save screenshots there.
 */

/** chat's own database — where a message can be made older than the edit window, which no API can do. */
const CHAT_DATABASE_URL =
  process.env['CHAT_DATABASE_URL'] ?? 'postgresql://chat_owner:local@127.0.0.1:54432/chat';

const ageMessage = (messageId: string, minutes: number): void => {
  execFileSync('psql', [
    CHAT_DATABASE_URL,
    '-q',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `update chat.messages set created_at = created_at - interval '${minutes} minutes' where id = '${messageId}'`,
  ]);
};

/**
 * The bubble's own paragraph. `messageIn` also matches a reply's quote of the same words,
 * which is exactly what this suite has on screen once there is a reply to the message.
 */
const bubbleIn = (page: Page, body: string) =>
  thread(page)
    .getByRole('paragraph')
    .filter({ hasText: new RegExp(`^${body.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });

/** Sends `body` in the open thread and waits until the server has it. */
async function send(page: Page, body: string): Promise<void> {
  await page.getByPlaceholder('Message').fill(body);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(messageIn(page, body)).toBeVisible();
  await expect(thread(page).getByText('Sending…')).toHaveCount(0);
}

/**
 * Opens the action popover of the newest message — the same trigger reactions use — or of the
 * oldest, for a thread where the sender's own message is followed by someone's reply.
 */
async function openActions(page: Page, which: 'newest' | 'oldest' = 'newest'): Promise<void> {
  const triggers = page.getByRole('button', { name: 'Add reaction' });
  await (which === 'newest' ? triggers.last() : triggers.first()).click();
}

/** What another member's open thread does when it syncs — the path an offline client takes. */
async function syncNow(page: Page): Promise<void> {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

interface Wire {
  readonly id: string;
  readonly kind: string;
  readonly senderId: string;
  readonly body: string;
  readonly seq: number;
  readonly editedAt?: string;
  readonly mentions?: readonly { userId: string; start: number; length: number }[];
  readonly replyTo?: { original: { preview: string } | null };
}

const patchBody = (page: Page, token: string, conversationId: string, messageId: string, data: unknown) =>
  page.request.patch(`/api/v1/conversations/${conversationId}/messages/${messageId}/body`, {
    headers: { Authorization: `Bearer ${token}` },
    data,
  });

test('editing: the sender changes the text, everyone sees it with an (edited) label, and replies and the pin follow', async ({
  browser,
}) => {
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anToken = await tokenOf(an);
  const binhToken = await tokenOf(binh);
  const anApi = apiFor(an.request, anToken);
  const binhApi = apiFor(binh.request, binhToken);
  const id = runId();

  const conversationId = await groupWith(anApi, `edit ${id}`, ['binh']);
  const shots = process.env['E2E_SHOTS_DIR'];
  const original = `meet at 7 ${id}`;
  const corrected = `meet at 8 ${id}`;

  await an.goto(`/c/${conversationId}`);
  await send(an, original);
  const [sent] = (await history(anApi, conversationId)) as unknown as Wire[];
  if (sent === undefined) throw new Error('the message should be stored');

  await test.step('another member replies to it and the sender pins it, so there is something to follow the edit', async () => {
    await binhApi.post(`/conversations/${conversationId}/messages`, {
      kind: 'text',
      body: `ok ${id}`,
      clientMsgId: crypto.randomUUID(),
      replyToMessageId: sent.id,
    });
    await anApi.put(`/conversations/${conversationId}/pin`, { messageId: sent.id });
    await an.reload();
    await expect(an.getByRole('region', { name: 'Pinned message' })).toContainText(original);
  });

  await binh.goto(`/c/${conversationId}`);
  await expect(bubbleIn(binh, original)).toBeVisible();

  await test.step('Edit opens the composer on the message, labelled as an edit, and Escape leaves it untouched', async () => {
    await openActions(an, 'oldest');
    await an.getByRole('button', { name: 'Edit message' }).click();
    await expect(an.locator('[data-edit-bar]')).toContainText('Editing message');
    await expect(an.getByPlaceholder('Message')).toHaveValue(original);
    await expect(an.getByRole('button', { name: 'Save changes' })).toBeVisible();

    await an.getByPlaceholder('Message').press('Escape');
    await expect(an.locator('[data-edit-bar]')).toHaveCount(0);
    await expect(an.getByPlaceholder('Message')).toHaveValue('');
    expect(
      ((await history(anApi, conversationId)) as unknown as Wire[]).find((m) => m.id === sent.id)?.body,
    ).toBe(original);
  });

  await test.step('saving replaces the text in place: same message, same seq, nothing new in the thread', async () => {
    await openActions(an, 'oldest');
    await an.getByRole('button', { name: 'Edit message' }).click();
    await an.getByPlaceholder('Message').fill(corrected);
    if (shots !== undefined) await an.screenshot({ path: `${shots}/edit-composer.png` });
    await an.getByRole('button', { name: 'Save changes' }).click();

    await expect(bubbleIn(an, corrected)).toBeVisible();
    await expect(bubbleIn(an, original)).toHaveCount(0);
    await expect(an.locator('[data-edit-bar]')).toHaveCount(0);
    await expect(an.getByTestId('edited-label').filter({ hasText: '(edited)' }).first()).toBeVisible();

    if (shots !== undefined) await an.screenshot({ path: `${shots}/edited-bubble.png` });

    const stored = ((await history(anApi, conversationId)) as unknown as Wire[]).filter(
      (m) => m.kind === 'text' && m.senderId === sent.senderId,
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id: sent.id, seq: sent.seq, body: corrected });
    expect(stored[0]?.editedAt).toBeDefined();
  });

  await test.step('the other member’s open thread converges on its next sync — no reload', async () => {
    await expect(bubbleIn(binh, original)).toBeVisible();
    await syncNow(binh);
    await expect(bubbleIn(binh, corrected)).toBeVisible();
    await expect(bubbleIn(binh, original)).toHaveCount(0);
    await expect(thread(binh).getByTestId('edited-label')).toBeVisible();
  });

  await test.step('the pin bar and the reply’s quote show the new text', async () => {
    await expect(an.getByRole('region', { name: 'Pinned message' })).toContainText(corrected);
    await expect(an.getByRole('region', { name: 'Pinned message' })).not.toContainText(original);
    await expect(thread(an).getByRole('button', { name: /^Go to the original message/ })).toContainText(
      corrected,
    );

    const reply = ((await history(binhApi, conversationId)) as unknown as Wire[]).find(
      (m) => m.body === `ok ${id}`,
    );
    expect(reply?.replyTo?.original?.preview).toBe(corrected);
  });

  await test.step('nobody else may edit it, and the server says so', async () => {
    const response = await patchBody(binh, binhToken, conversationId, sent.id, { body: 'hijacked' });
    expect(response.status()).toBe(403);
    expect(
      ((await history(anApi, conversationId)) as unknown as Wire[]).find((m) => m.id === sent.id)?.body,
    ).toBe(corrected);
  });

  await test.step('saving the same text again is a no-op: the edit time does not move', async () => {
    const before = ((await history(anApi, conversationId)) as unknown as Wire[]).find(
      (m) => m.id === sent.id,
    );
    const response = await patchBody(an, anToken, conversationId, sent.id, { body: corrected });
    expect(response.status()).toBe(200);
    const after = ((await history(anApi, conversationId)) as unknown as Wire[]).find((m) => m.id === sent.id);
    expect(after?.editedAt).toBe(before?.editedAt);
  });

  await test.step('a retracted message cannot be edited, and shows no (edited) label', async () => {
    const retract = await an.request.patch(`/api/v1/conversations/${conversationId}/messages/${sent.id}`, {
      headers: { Authorization: `Bearer ${anToken}` },
      data: {},
    });
    expect(retract.ok()).toBeTruthy();
    const response = await patchBody(an, anToken, conversationId, sent.id, { body: 'resurrect' });
    expect(response.status()).toBe(400);
    const stored = ((await history(anApi, conversationId)) as unknown as Wire[]).find(
      (m) => m.id === sent.id,
    );
    expect(stored?.body).toBe('');
    expect(stored?.editedAt).toBeUndefined();
  });

  await an.context().close();
  await binh.context().close();
});

test('editing: once the window has passed the action is gone and the server refuses', async ({ browser }) => {
  const an = await signedInPage(browser, AN);
  const token = await tokenOf(an);
  const api = apiFor(an.request, token);
  const id = runId();

  const conversationId = await groupWith(api, `edit window ${id}`, ['binh']);
  const body = `too old to change ${id}`;
  await an.goto(`/c/${conversationId}`);
  await send(an, body);
  const [sent] = (await history(api, conversationId)) as unknown as Wire[];
  if (sent === undefined) throw new Error('the message should be stored');

  await test.step('inside the window the action is offered', async () => {
    await openActions(an);
    await expect(an.getByRole('button', { name: 'Edit message' })).toBeVisible();
    await an.keyboard.press('Escape');
  });

  await test.step('twenty minutes later it is not offered, and a direct call is 403', async () => {
    ageMessage(sent.id, 20);
    await an.reload();
    await expect(messageIn(an, body)).toBeVisible();
    await openActions(an);
    await expect(an.getByRole('button', { name: 'Reply', exact: true })).toBeVisible();
    await expect(an.getByRole('button', { name: 'Edit message' })).toHaveCount(0);

    const response = await patchBody(an, token, conversationId, sent.id, { body: 'late edit' });
    expect(response.status()).toBe(403);
    expect(
      ((await history(api, conversationId)) as unknown as Wire[]).find((m) => m.id === sent.id)?.body,
    ).toBe(body);
  });

  await an.context().close();
});

test('mentions: @ opens a keyboard-driven member picker, the message stores who was named, and the list marks it until read', async ({
  browser,
}) => {
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anToken = await tokenOf(an);
  const anApi = apiFor(an.request, anToken);
  const binhApi = apiFor(binh.request, await tokenOf(binh));
  const id = runId();

  const groupName = `mention ${id}`;
  const conversationId = await groupWith(anApi, groupName, ['binh']);
  const binhUser = await findUser(anApi, 'binh');

  await an.goto(`/c/${conversationId}`);
  const box = an.getByPlaceholder('Message');

  await test.step('typing @ in a group opens a listbox of the other members, named by the text box', async () => {
    await box.fill('hello @');
    const list = an.getByRole('listbox', { name: 'Mention a member' });
    await expect(list).toBeVisible();
    await expect(list.getByRole('option')).toHaveCount(1);
    await expect(list.getByRole('option', { name: /Bình/ })).toHaveAttribute('aria-selected', 'true');
    await expect(box).toHaveAttribute('aria-controls', (await list.getAttribute('id')) ?? '');
    await expect(box).toHaveAttribute('aria-activedescendant', /mention-option-/);
    // The caller is never offered to themselves.
    await expect(list.getByRole('option', { name: /An Nguyễn/ })).toHaveCount(0);
  });

  await test.step('Escape closes it and keeps what was typed; typing a new @ opens it again', async () => {
    await box.press('Escape');
    await expect(an.getByRole('listbox')).toHaveCount(0);
    await expect(box).toHaveValue('hello @');
    await box.fill('hello ');
    await box.pressSequentially('@bi');
    await expect(an.getByRole('listbox', { name: 'Mention a member' })).toBeVisible();
  });

  await test.step('Enter picks, inserts the full name and does not send', async () => {
    await box.press('Enter');
    await expect(an.getByRole('listbox')).toHaveCount(0);
    await expect(box).toHaveValue(/^hello @Bình Trần $/);
    await expect(thread(an).getByText('Sending…')).toHaveCount(0);
  });

  await test.step('sending stores the mention as a range into the body, and the bubble highlights it', async () => {
    await box.pressSequentially(`see you ${id}`);
    await an.getByRole('button', { name: 'Send' }).click();
    await expect(thread(an).locator('[data-mention]')).toHaveText('@Bình Trần');

    const stored = ((await history(anApi, conversationId)) as unknown as Wire[]).find((m) =>
      m.body.includes(id),
    );
    expect(stored?.body).toBe(`hello @Bình Trần see you ${id}`);
    expect(stored?.mentions).toEqual([{ userId: binhUser.id, start: 6, length: 10 }]);
    expect(stored?.body.slice(6, 16)).toBe('@Bình Trần');
  });

  await test.step('the server refuses a mention of someone outside the group, and a range the text does not back', async () => {
    const send = (data: unknown) =>
      an.request.post(`/api/v1/conversations/${conversationId}/messages`, {
        headers: { Authorization: `Bearer ${anToken}` },
        data,
      });
    const stranger = await findUser(anApi, 'chi');
    // `chi` is seeded but is not in this group.
    const outsider = await send({
      kind: 'text',
      body: 'hi @Chi Lê',
      clientMsgId: crypto.randomUUID(),
      mentions: [{ userId: stranger.id, start: 3, length: 7 }],
    });
    expect(outsider.status()).toBe(400);
    const misplaced = await send({
      kind: 'text',
      body: 'hi there',
      clientMsgId: crypto.randomUUID(),
      mentions: [{ userId: binhUser.id, start: 0, length: 4 }],
    });
    expect(misplaced.status()).toBe(400);
  });

  await test.step('the mentioned member sees an @ badge on the row, which clears once they read it', async () => {
    await binh.reload();
    const row = conversationRows(binh).filter({ hasText: groupName });
    await expect(row.getByTestId('mention-badge')).toBeVisible();
    await expect(row.getByTestId('mention-badge')).toHaveAccessibleName('You were mentioned');
    await expect(row.getByTestId('unread-badge')).toBeVisible();
    if (process.env['E2E_SHOTS_DIR'] !== undefined) {
      await binh.screenshot({ path: `${process.env['E2E_SHOTS_DIR']}/list-mention-badge.png` });
    }

    // The one who sent it has nothing to be told about.
    await an.reload();
    await expect(
      conversationRows(an).filter({ hasText: groupName }).getByTestId('mention-badge'),
    ).toHaveCount(0);

    await row.click();
    await expect(thread(binh).locator('[data-mention]')).toHaveText('@Bình Trần');
    await binh.waitForResponse((r) => r.url().includes('/read') && r.request().method() === 'PUT');
    await binh.reload();
    await expect(
      conversationRows(binh).filter({ hasText: groupName }).getByTestId('mention-badge'),
    ).toHaveCount(0);
    expect(
      ((await binhApi.get('/conversations')) as Array<{ id: string; hasUnreadMention?: boolean }>).find(
        (c) => c.id === conversationId,
      )?.hasUnreadMention,
    ).toBeUndefined();
  });

  await test.step('editing a mention away drops it from the stored message, and the highlight with it', async () => {
    const stored = ((await history(anApi, conversationId)) as unknown as Wire[]).find((m) =>
      m.body.includes(id),
    );
    if (stored === undefined) throw new Error('the message should be stored');
    await an.goto(`/c/${conversationId}`);
    await openActions(an);
    await an.getByRole('button', { name: 'Edit message' }).click();
    await an.getByPlaceholder('Message').fill(`never mind ${id}`);
    await an.getByRole('button', { name: 'Save changes' }).click();
    await expect(messageIn(an, `never mind ${id}`)).toBeVisible();
    await expect(thread(an).locator('[data-mention]')).toHaveCount(0);

    const after = ((await history(anApi, conversationId)) as unknown as Wire[]).find(
      (m) => m.id === stored.id,
    );
    expect(after?.mentions).toBeUndefined();
    expect(after?.editedAt).toBeDefined();
  });

  await an.context().close();
  await binh.context().close();
});

// 390 phone, 820 tablet, 1280 laptop — the three widths the layout contract names.
const DESKTOP_1280: Viewport = { name: 'desktop 1280', width: 1280, height: 800 };
for (const viewport of [VIEWPORTS[0], VIEWPORTS[2], DESKTOP_1280]) {
  if (viewport === undefined) continue;
  for (const scheme of ['light', 'dark'] as const) {
    test(`mentions: the picker, the highlight and the @ badge hold at ${viewport.name} in ${scheme}`, async ({
      browser,
    }) => {
      const context = await contextFor(browser, viewport, scheme);
      const an = await context.newPage();
      await signIn(an, AN);
      const anApi = apiFor(an.request, await tokenOf(an));
      const id = runId();
      const groupName = `mention ui ${id}`;
      const conversationId = await groupWith(anApi, groupName, ['binh']);
      const binhUser = await findUser(anApi, 'binh');
      await anApi.post(`/conversations/${conversationId}/messages`, {
        kind: 'text',
        body: `ping @Bình Trần ${id}`,
        clientMsgId: crypto.randomUUID(),
        mentions: [{ userId: binhUser.id, start: 5, length: 10 }],
      });

      await an.goto(`/c/${conversationId}`);
      const box = an.getByPlaceholder('Message');
      await box.fill('@');
      const list = an.getByRole('listbox', { name: 'Mention a member' });
      await expect(list).toBeVisible();

      await test.step('the picker sits inside the viewport, above the composer, and its rows are tap-sized', async () => {
        const size = an.viewportSize();
        const box_ = await list.boundingBox();
        const composer = await box.boundingBox();
        if (size === null || box_ === null || composer === null) throw new Error('layout not measurable');
        expect(box_.x).toBeGreaterThanOrEqual(0);
        expect(box_.x + box_.width).toBeLessThanOrEqual(size.width + 1);
        expect(box_.y).toBeGreaterThanOrEqual(0);
        expect(box_.y + box_.height).toBeLessThanOrEqual(composer.y + 1);
        const row = await list.getByRole('option').first().boundingBox();
        expect(row?.height ?? 0).toBeGreaterThanOrEqual(viewport.width < 1400 ? 44 : 40);
        expect(
          await an.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          'no horizontal scroll',
        ).toBe(true);
      });

      const shots = process.env['E2E_SHOTS_DIR'];
      if (shots !== undefined) {
        await an.screenshot({ path: `${shots}/picker-${viewport.width}-${scheme}.png` });
      }
      await box.press('Escape');
      await box.fill('');

      await test.step('the highlighted name is drawn as a mark with its own weight', async () => {
        const mark = thread(an).locator('[data-mention]');
        await expect(mark).toHaveText('@Bình Trần');
        expect(await mark.evaluate((el) => getComputedStyle(el).fontWeight)).toBe('600');
        if (shots !== undefined) {
          await an.screenshot({ path: `${shots}/bubble-${viewport.width}-${scheme}.png` });
        }
      });

      await context.close();
    });
  }
}
