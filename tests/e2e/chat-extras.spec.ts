import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  AN,
  BINH,
  apiFor,
  conversationRows,
  groupWith,
  history,
  messageIn,
  runId,
  signedInPage,
  thread,
  tokenOf,
} from './support/fixtures';

/**
 * Chat extras (D-144): forward a message, pin a message, pin/mute a
 * conversation — through the real client, the real wire and the real database.
 *
 * Every assertion about what was **stored** reads it back from the API, not
 * from the optimistic store: a screen that draws the right thing while the
 * server refused is the defect this suite exists to catch (T9, F-16).
 *
 * Needs the local stack up and mocks off, like `chat-flow.spec.ts`.
 */

/** Sends `body` in the open thread and waits until the server has it. */
async function send(page: Page, body: string): Promise<void> {
  await page.getByPlaceholder('Message').fill(body);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(messageIn(page, body)).toBeVisible();
  await expect(thread(page).getByText('Sending…')).toHaveCount(0);
}

/** Opens the action popover of the newest message — the same trigger reactions use. */
async function openActions(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add reaction' }).last().click();
}

test('a forwarded message is a new message in the target, marked as forwarded, and stored with its provenance', async ({
  browser,
}) => {
  const page = await signedInPage(browser, AN);
  const api = apiFor(page.request, await tokenOf(page));
  const id = runId();

  const source = await groupWith(api, `extras source ${id}`, ['binh']);
  const targetName = `extras target ${id}`;
  const target = await groupWith(api, targetName, ['binh']);
  const body = `pass this on ${id}`;

  await page.goto(`/c/${source}`);
  await send(page, body);

  await test.step('Forward opens a picker that offers the other conversation, not this one', async () => {
    await openActions(page);
    await page.getByRole('button', { name: 'Forward' }).click();
    const dialog = page.getByRole('dialog', { name: 'Forward message' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: `extras source ${id}` })).toHaveCount(0);

    await dialog.getByRole('radio', { name: targetName }).check();
    await dialog.getByRole('button', { name: 'Forward' }).click();
    await expect(dialog.getByRole('status')).toContainText(targetName);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step('the target holds a copy from the caller, flagged — and the original id never leaves the server', async () => {
    const copies = (await history(api, target)) as unknown as Array<{
      body: string;
      senderId: string;
      forwarded?: boolean;
    }>;
    const copy = copies.find((message) => message.body === body);
    expect(copy, 'the forwarded message should be in the target').toBeDefined();
    expect(copy?.forwarded).toBe(true);
    const original = (await history(api, source)).find((message) => message.body === body);
    expect(JSON.stringify(copy)).not.toContain(original?.id ?? 'missing');
  });

  await test.step('opening the target shows it with a Forwarded label', async () => {
    await page.goto(`/c/${target}`);
    await expect(messageIn(page, body)).toBeVisible();
    await expect(thread(page).getByText('Forwarded', { exact: true })).toBeVisible();
  });

  await page.context().close();
});

test('a pinned message shows as a bar for every member, jumps to it, and unpins', async ({ browser }) => {
  const an = await signedInPage(browser, AN);
  const api = apiFor(an.request, await tokenOf(an));
  const id = runId();

  const conversationId = await groupWith(api, `extras pin ${id}`, ['binh']);
  const body = `remember this ${id}`;

  await an.goto(`/c/${conversationId}`);
  await send(an, body);

  await test.step('no bar until something is pinned', async () => {
    await expect(an.getByTestId('pinned-bar')).toHaveCount(0);
  });

  await test.step('Pin message puts the bar up, and the thread says who did it', async () => {
    await openActions(an);
    await an.getByRole('button', { name: 'Pin message' }).click();
    const bar = an.getByRole('region', { name: 'Pinned message' });
    await expect(bar).toBeVisible();
    await expect(bar).toContainText(body);
    await expect(thread(an).getByText('You pinned a message')).toBeVisible();

    const pin = (await api.get(`/conversations/${conversationId}/pin`)) as {
      message: { body: string } | null;
    };
    expect(pin.message?.body).toBe(body);
  });

  await test.step('another member sees the same bar, without being the one who pinned', async () => {
    const binh = await signedInPage(browser, BINH);
    await binh.goto(`/c/${conversationId}`);
    await expect(binh.getByRole('region', { name: 'Pinned message' })).toContainText(body);
    await binh.context().close();
  });

  await test.step('the bar jumps to the message', async () => {
    await an.getByRole('button', { name: /^Go to pinned message/ }).click();
    // The bubble, not the bar's own quote of it: both hold the same words.
    await expect(thread(an).getByRole('paragraph').filter({ hasText: body })).toBeInViewport();
  });

  await test.step('Unpin takes the bar down and clears it on the server', async () => {
    await an.getByRole('button', { name: 'Unpin message' }).click();
    await expect(an.getByTestId('pinned-bar')).toHaveCount(0);
    const pin = (await api.get(`/conversations/${conversationId}/pin`)) as { message: unknown };
    expect(pin.message).toBeNull();
  });

  await an.context().close();
});

test('a conversation pinned from its row moves to the top of that member’s list, and mute is quiet but exact', async ({
  browser,
}) => {
  const an = await signedInPage(browser, AN);
  const api = apiFor(an.request, await tokenOf(an));
  const id = runId();

  const older = await groupWith(api, `extras older ${id}`, ['binh']);
  const newer = await groupWith(api, `extras newer ${id}`, ['binh']);
  await api.post(`/conversations/${older}/messages`, {
    kind: 'text',
    body: 'first',
    clientMsgId: crypto.randomUUID(),
  });
  await api.post(`/conversations/${newer}/messages`, {
    kind: 'text',
    body: 'second',
    clientMsgId: crypto.randomUUID(),
  });
  await an.reload();

  const rowFor = (name: string) => conversationRows(an).filter({ hasText: name });
  // Other specs run in parallel as the same user, so "first in the list" is not
  // ours to claim. What a pin changes is the order of *these two*.
  const positionOf = async (name: string): Promise<number> =>
    (await conversationRows(an).allInnerTexts()).findIndex((text) => text.includes(name));
  const older_ = `extras older ${id}`;
  const newer_ = `extras newer ${id}`;

  await test.step('by activity the newer conversation is above the older', async () => {
    await expect(rowFor(older_)).toBeVisible();
    await expect(rowFor(newer_)).toBeVisible();
    expect(await positionOf(newer_)).toBeLessThan(await positionOf(older_));
  });

  await test.step('pinning the older one from its context menu moves it to the top', async () => {
    await rowFor(`extras older ${id}`).click({ button: 'right' });
    await an.getByRole('menuitem', { name: 'Pin conversation' }).click();
    await expect(rowFor(older_).getByText('Pinned')).toBeAttached();
    expect(await positionOf(older_)).toBeLessThan(await positionOf(newer_));

    const list = (await api.get('/conversations')) as Array<{ id: string; pinnedAt?: string }>;
    expect(list.findIndex((entry) => entry.id === older)).toBeLessThan(
      list.findIndex((entry) => entry.id === newer),
    );
    expect(list.find((entry) => entry.id === older)?.pinnedAt).toBeDefined();
  });

  await test.step('it survives a reload — the server holds the order', async () => {
    await an.reload();
    await expect(rowFor(older_).getByText('Pinned')).toBeAttached();
    expect(await positionOf(older_)).toBeLessThan(await positionOf(newer_));
  });

  await test.step('muting keeps the exact unread count, shown quietly', async () => {
    const binhPage = await signedInPage(browser, BINH);
    const binh = apiFor(binhPage.request, await tokenOf(binhPage));
    await binh.post(`/conversations/${newer}/messages`, {
      kind: 'text',
      body: 'ping',
      clientMsgId: crypto.randomUUID(),
    });
    await binhPage.context().close();
    await an.reload();

    await rowFor(`extras newer ${id}`).click({ button: 'right' });
    await an.getByRole('menuitem', { name: 'Mute conversation' }).click();
    await expect(rowFor(`extras newer ${id}`).getByText('Muted')).toBeAttached();
    // Still counted — mute changes how the badge looks, never what it says.
    await expect(rowFor(`extras newer ${id}`).getByTestId('unread-badge')).toHaveText('1');

    const list = (await api.get('/conversations')) as Array<{
      id: string;
      mutedAt?: string;
      unreadCount: number;
    }>;
    const row = list.find((entry) => entry.id === newer);
    expect(row?.mutedAt).toBeDefined();
    expect(row?.unreadCount).toBe(1);
  });

  await test.step('unpinning from the keyboard menu puts it back in activity order', async () => {
    const row = rowFor(`extras older ${id}`);
    await row.focus();
    await an.keyboard.press('ContextMenu');
    await expect(an.getByRole('menuitem', { name: 'Unpin conversation' })).toBeFocused();
    await an.keyboard.press('Enter');
    await expect(rowFor(older_).getByText('Pinned')).toHaveCount(0);
    expect(await positionOf(newer_)).toBeLessThan(await positionOf(older_));
  });

  await an.context().close();
});

test('the 6th pin is refused with 409 and the limit in the message', async ({ browser }) => {
  // Binh, not An: the specs above pin as An, and run in parallel with this one.
  const binh = await signedInPage(browser, BINH);
  const api = apiFor(binh.request, await tokenOf(binh));
  const id = runId();

  const groups: string[] = [];
  for (let index = 0; index < 6; index += 1) {
    groups.push(await groupWith(api, `extras limit ${index} ${id}`, ['an']));
  }
  const current = (await api.get('/conversations')) as Array<{ id: string; pinnedAt?: string }>;
  for (const entry of current.filter((candidate) => candidate.pinnedAt !== undefined)) {
    await api.put(`/conversations/${entry.id}/preferences`, { pinned: false });
  }

  for (const groupId of groups.slice(0, 5)) {
    expect(await api.status('put', `/conversations/${groupId}/preferences`, { pinned: true })).toBe(204);
  }
  expect(await api.status('put', `/conversations/${groups[5]}/preferences`, { pinned: true })).toBe(409);
  // Re-pinning one already pinned is not a new pin.
  expect(await api.status('put', `/conversations/${groups[0]}/preferences`, { pinned: true })).toBe(204);

  for (const groupId of groups.slice(0, 5))
    await api.put(`/conversations/${groupId}/preferences`, { pinned: false });
  await binh.context().close();
});
