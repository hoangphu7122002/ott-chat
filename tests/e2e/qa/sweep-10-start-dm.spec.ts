import { test, expect } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';
import { register, signInAs, apiFor, runId } from './sweep-support';
import { messageIn, conversationList } from '@e2e/support/fixtures';
import { screenText, bubble } from './ui-support';

/**
 * D-120: a contact is a friend, so "Add" is a request the other person must
 * accept. The accept is done through the API, as that person — this spec is
 * about the requester's screen, not the recipient's.
 */
async function acceptRequestFrom(request: APIRequestContext, recipientToken: string, fromUserId: string) {
  const api = apiFor(request, recipientToken);
  const incoming = (await api.get('/friend-requests?direction=incoming')) as {
    id: string;
    fromUserId: string;
  }[];
  const pending = incoming.find((r) => r.fromUserId === fromUserId);
  expect(pending, 'the recipient sees the request').toBeDefined();
  await api.post(`/friend-requests/${pending!.id}/accept`, {});
}

/*
 * `messageIn(page, body)` rather than `page.getByText(body)`: since T1 the
 * conversation list stays beside the thread and previews the last message, so
 * a bare getByText matches the preview AND the bubble and fails strict mode —
 * a failure that reads like a missing message and is not one (T11's reason 3;
 * repaired across the qa suite by T24). It scopes to the thread landmark.
 */

test('W-13 start a 1:1 purely from the UI; rows name the peer; same DM reused', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'dmA');
  const b = await register(request, 'dmB');
  const c = await register(request, 'dmC');
  const bName = `Binh ${runId()}`;
  const cName = `Chi ${runId()}`;
  await request.patch('/api/v1/me', {
    headers: { Authorization: `Bearer ${b.token}` },
    data: { displayName: bName },
  });
  await request.patch('/api/v1/me', {
    headers: { Authorization: `Bearer ${c.token}` },
    data: { displayName: cName },
  });
  const pageA = await signInAs(browser, a.email, errors);

  // from / via "New message" -> search result -> Message
  // `.first()`: the pane's header carries *New message* and so does the empty
  // state below it, and this user's list is empty on the first visit — two
  // links with one accessible name. The header one is the one a user with
  // conversations would also have (EVAL D4), so it is the one to click.
  await conversationList(pageA)
    .getByRole('link', { name: /new message/i })
    .first()
    .click();
  await pageA.getByPlaceholder('Search by name or email').fill(bName);
  await pageA.getByRole('button', { name: `message ${bName}` }).click();
  await expect(pageA).toHaveURL(/\/c\//);
  const convB = new URL(pageA.url()).pathname.split('/').pop()!;
  const body = `hi from ui ${runId()}`;
  await pageA.getByPlaceholder('Message').fill(body);
  await pageA.getByRole('button', { name: 'Send' }).click();
  // `#<seq>` is out of the DOM by design (see sweep-02); the send has landed
  // when the optimistic `Sending…` has cleared.
  await expect(bubble(pageA, body).getByText('Sending…')).toHaveCount(0, { timeout: 10000 });

  // second DM via contact list "Message"
  await pageA.goto('/contacts');
  await pageA.getByPlaceholder('Search by name or email').fill(cName);
  await pageA.locator('li', { hasText: cName }).getByRole('button', { name: 'Add' }).click();
  await expect(pageA.locator('li', { hasText: cName }).getByText('Request sent')).toBeVisible();
  // C becomes a contact once C accepts (D-120); only then is C in the list below.
  await acceptRequestFrom(request, c.token, a.id);
  await pageA.reload();
  await pageA
    .getByRole('button', { name: `message ${cName}` })
    .first()
    .click();
  await expect(pageA).toHaveURL(/\/c\//);
  const convC = new URL(pageA.url()).pathname.split('/').pop()!;
  expect(convC).not.toBe(convB);

  // again to B -> same conversation
  await pageA.goto('/contacts');
  await pageA.getByPlaceholder('Search by name or email').fill(bName);
  await pageA.getByRole('button', { name: `message ${bName}` }).click();
  await expect(pageA).toHaveURL(new RegExp(convB));
  await expect(messageIn(pageA, body)).toBeVisible();

  // list rows distinguish the two DMs; B sees A's name and the message
  await pageA.goto('/');
  const early = await screenText(pageA);
  await pageA.waitForTimeout(2000);
  console.log('A list immediately after goto:', JSON.stringify(early));
  const listA = await screenText(pageA);
  const pageB = await signInAs(browser, b.email, errors);
  await pageB.waitForTimeout(2000);
  const listB = await screenText(pageB);
  const meA = (await apiFor(request, a.token).get('/me')) as { displayName: string };
  await pageB.getByRole('link', { name: new RegExp(meA.displayName) }).click();
  await expect(messageIn(pageB, body)).toBeVisible();
  console.log('A list:', JSON.stringify(listA), '\nB list:', JSON.stringify(listB));
  console.log('console errors:', [...new Set(errors)]);
  expect(listA).toContain(bName);
  expect(listA).toContain(cName);
  expect(listA).not.toContain('Direct message');
  expect(listB).toContain(meA.displayName);
});
