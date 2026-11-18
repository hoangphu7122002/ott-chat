import { test, expect } from '@playwright/test';
import { apiFor, messageIn } from '@e2e/support/fixtures';
import { screenText } from '@e2e/qa/ui-support';
import { register, signInUi } from '@e2e/qa/privacy-support';
import { uploadAvatar } from '@e2e/qa/avatar-support';

/** Item 6 regression probes: does the cached first paint get corrected by the network after a reload? */

test('P8 unread badge read elsewhere: corrected after reload within 10s', async ({ browser, request }) => {
  const a = await register(request, 'ua');
  const b = await register(request, 'ub');
  const apiA = apiFor(request, a.token);
  const conv = ((await apiA.post('/conversations', { kind: 'direct', userId: b.id })) as { id: string }).id;
  await apiA.post(`/conversations/${conv}/messages`, {
    kind: 'text',
    body: 'x1',
    clientMsgId: crypto.randomUUID(),
  });
  const d2 = await (await browser.newContext()).newPage();
  await d2.goto('/');
  await signInUi(d2, b.email);
  await expect(d2.getByTestId('unread-badge')).toBeVisible();
  await d2.waitForTimeout(1500);
  const d1 = await (await browser.newContext()).newPage();
  await d1.goto('/');
  await signInUi(d1, b.email);
  await d1.goto(`/c/${conv}`);
  await expect(messageIn(d1, 'x1')).toBeVisible();
  await d1.waitForTimeout(2000);
  await d2.reload();
  const t0 = Date.now();
  const samples: string[] = [];
  let cleared = -1;
  while (Date.now() - t0 < 10000) {
    const n = await d2.getByTestId('unread-badge').count();
    samples.push(`${Date.now() - t0}:${n}`);
    if (n === 0 && Date.now() - t0 > 300) {
      cleared = Date.now() - t0;
      break;
    }
    await d2.waitForTimeout(250);
  }
  console.log('badge samples', samples.join(' '), 'cleared at', cleared);
  expect(cleared, 'stale unread badge from cache never corrected').toBeGreaterThan(0);
});

test('P9 avatar saved, reload: the page shows the saved avatar within 10s', async ({ browser, request }) => {
  const u = await register(request, 'av');
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await signInUi(page, u.email);
  await page.goto('/profile');
  // Uploaded, not pasted (release #11 C2, D-122): the "Avatar URL" box is gone.
  await uploadAvatar(page);
  // reload right away, like a user would (sweep-01:126)
  const me = (await apiFor(request, u.token).get('/me')) as { avatarUrl: string | null };
  console.log('server avatarUrl', me.avatarUrl);
  expect(me.avatarUrl).not.toBeNull();
  const avatarImg = page.getByLabel('Your avatar').locator('img');
  await page.reload();
  await page.waitForTimeout(3000);
  console.log(
    'img after reload:',
    await avatarImg.evaluateAll((els) => els.map((el) => el.getAttribute('src'))),
  );
  await page.reload();
  await page.waitForTimeout(3000);
  console.log(
    'img after 2nd reload:',
    await avatarImg.evaluateAll((els) => els.map((el) => el.getAttribute('src'))),
  );
  await expect(avatarImg).toHaveAttribute('src', me.avatarUrl ?? '', { timeout: 10000 });
});

test('P10 contact added (request accepted, D-120), reload: contact list shows it within 10s', async ({
  browser,
  request,
}) => {
  const u = await register(request, 'ca');
  const peer = await register(request, 'cb');
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await signInUi(page, u.email);
  await page.goto('/contacts');
  const q = peer.email.split('@')[0]!;
  await page.getByPlaceholder('Search by name or email').fill(q);
  await page.locator('li', { hasText: q }).getByRole('button', { name: 'Add' }).click();
  // D-120: "Add" is a friend request; the peer is a contact once they accept.
  // The accept happens through the API, as the peer, so what this reload must
  // show is a change the persisted contacts cache (Q-5) has not seen yet.
  await expect(page.locator('li', { hasText: q }).getByText('Request sent')).toBeVisible();
  const peerApi = apiFor(request, peer.token);
  const incoming = (await peerApi.get('/friend-requests?direction=incoming')) as {
    id: string;
    fromUserId: string;
  }[];
  const pending = incoming.find((r) => r.fromUserId === u.id);
  expect(pending, 'the peer sees the request').toBeDefined();
  await peerApi.post(`/friend-requests/${pending!.id}/accept`, {});
  console.log(
    'server /contacts',
    JSON.stringify(await apiFor(request, u.token).get('/contacts')).slice(0, 200),
  );
  await page.reload();
  await page.waitForTimeout(3000);
  console.log('contacts after reload:', JSON.stringify((await screenText(page)).slice(0, 400)));
  await expect(page.getByRole('region', { name: 'Your contacts' }).getByRole('link').first()).toBeVisible({
    timeout: 10000,
  });
});
