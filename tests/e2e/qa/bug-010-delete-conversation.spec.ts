import { expect, test } from '@playwright/test';
import { conversationRows, thread } from '@e2e/support/fixtures';
import { bubble } from './ui-support';
import { befriend, directOf, openAs, person, runLabel, sendText } from './bug-support';

/**
 * QA bug sheet — BUG-010: a conversation row has a "Delete conversation" action that
 * hides the thread for **the person who pressed it only**, clears their history, and
 * brings the thread back (without the old messages) when something new arrives.
 *
 * The control is the row's `…` menu ("Conversation options"), where Pin and Mute are
 * today. If a confirmation dialog is added, its confirm button is clicked too.
 */
test('[BUG-010] delete conversation: gone for me, untouched for them, new message brings it back without old history', async ({
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const a = await person(request, 'b10a');
  const b = await person(request, 'b10b');
  await befriend(a, b);
  const conversationId = await directOf(a, b);
  const old = `before-delete-${runLabel()}`;
  const fresh = `after-delete-${runLabel()}`;
  await sendText(a.api, conversationId, old);
  await sendText(b.api, conversationId, `${old}-reply`);

  const pa = (await openAs(browser, a.email)).page;
  const pb = (await openAs(browser, b.email)).page;
  await pa.goto('/');
  const row = conversationRows(pa).filter({ hasText: old });
  await expect(row.first(), 'precondition: the conversation is in A’s list').toBeVisible();

  // The action: row menu → Delete conversation (+ confirm, if there is one).
  await row.first().hover();
  await pa.getByRole('button', { name: 'Conversation options' }).first().click();
  const remove = pa.getByRole('menuitem', { name: /delete/i });
  await expect(remove, 'the row menu must offer "Delete conversation"').toBeVisible({ timeout: 5_000 });
  await remove.click();
  const confirm = pa.getByRole('alertdialog').or(pa.getByRole('dialog'));
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.getByRole('button', { name: /delete/i }).click();
  }

  // Gone from A's list now, and still gone after a reload (it is saved, not just hidden in memory).
  await expect(conversationRows(pa).filter({ hasText: old })).toHaveCount(0);
  await pa.reload();
  await expect(conversationRows(pa).filter({ hasText: old })).toHaveCount(0);

  // B is unaffected: same row, full history.
  await pb.goto(`/c/${conversationId}`);
  await expect(bubble(pb, old)).toBeVisible();
  await expect(bubble(pb, `${old}-reply`)).toBeVisible();

  // A new message from B makes the thread reappear for A — with none of the old messages.
  await sendText(b.api, conversationId, fresh);
  await pa.reload();
  await expect(conversationRows(pa).filter({ hasText: fresh })).toBeVisible({ timeout: 15_000 });
  await pa.goto(`/c/${conversationId}`);
  await expect(bubble(pa, fresh)).toBeVisible();
  await expect(bubble(pa, old), 'deleted history must not come back').toHaveCount(0);
  await expect(thread(pa).getByText(`${old}-reply`)).toHaveCount(0);
});
