import { test, expect } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';
import { register, signInAs, apiFor } from './sweep-support';
import { screenText } from './ui-support';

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

test('FR-1.5 search hides full email; FR-1.6 add contact via UI (a request, D-120), contact after accept', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'ctA');
  const b = await register(request, 'ctB');
  const results = (await apiFor(request, a.token).get(
    `/users?q=${encodeURIComponent(b.email.split('@')[0]!)}`,
  )) as unknown[];
  console.log('search API ->', JSON.stringify(results));
  expect(JSON.stringify(results)).not.toContain(b.email);
  const page = await signInAs(browser, a.email, errors);
  await page.goto('/contacts');
  await page.getByPlaceholder('Search by name or email').fill(b.email.split('@')[0]!);
  const row = page.locator('li', { hasText: b.email.split('@')[0]! });
  await expect(row).toBeVisible();
  console.log('search row UI:', await row.innerText());
  expect(await screenText(page)).not.toContain(b.email);
  await row.getByRole('button', { name: 'Add' }).click();
  // D-120: the row says the request went, not that the person was added.
  await expect(row.getByText('Request sent')).toBeVisible();
  const before = JSON.stringify(await apiFor(request, a.token).get('/contacts'));
  expect(before, 'not a contact until they accept').not.toContain(b.id);
  await acceptRequestFrom(request, b.token, a.id);
  await page.reload();
  await expect(page.getByText('Loading contacts…')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Your contacts' }).getByRole('link').first()).toBeVisible();
  const list = await screenText(page);
  console.log('contacts after add:', JSON.stringify(list));
  const contacts = JSON.stringify(await apiFor(request, a.token).get('/contacts'));
  console.log('/contacts ->', contacts);
  expect(contacts).toContain(b.id);
  console.log('console errors:', [...new Set(errors)]);
  expect(list, 'the person (name) appears in the contact list, not a raw uuid').toContain(
    b.email.split('@')[0]!.toLowerCase(),
  );
});
