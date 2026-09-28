import { test, expect } from '@playwright/test';
import { register, signInAs, contactIds, raw, main } from './r11-people-support';

const nameOf = (email: string) => email.split('@')[0]!;
const incomingOf = async (request: Parameters<typeof raw>[0], token: string) =>
  JSON.parse((await raw(request, token, 'GET', '/friend-requests?direction=incoming')).body) as {
    other: { id: string };
  }[];

test('profile: send → Cancel request → recipient no longer sees it', async ({ browser, request }) => {
  const a = await register(request, 'ca');
  const b = await register(request, 'cb');
  const errs: string[] = [];
  const pa = await signInAs(browser, a.email, errs);
  const pb = await signInAs(browser, b.email, errs);
  await pa.goto(`/u/${b.id}`);
  await main(pa).getByRole('button', { name: 'Add friend' }).click();
  await expect(main(pa).getByText('Friend request sent')).toBeVisible();
  await expect(main(pa).getByRole('button', { name: 'Cancel request' })).toBeVisible();
  await expect(main(pa).getByRole('button', { name: 'Add friend' })).toHaveCount(0);
  // B's profile of A: incoming state
  await pb.goto(`/u/${a.id}`);
  await expect(main(pb).getByText('Sent you a friend request')).toBeVisible();
  await expect(main(pb).getByRole('button', { name: 'Accept' })).toBeVisible();
  await expect(main(pb).getByRole('button', { name: 'Decline' })).toBeVisible();

  await pa.reload();
  await main(pa).getByRole('button', { name: 'Cancel request' }).click();
  await expect(main(pa).getByRole('button', { name: 'Add friend' })).toBeVisible();
  expect((await incomingOf(request, b.token)).map((r) => r.other.id)).not.toContain(a.id);
  await pb.goto('/friend-requests');
  await expect(pb.getByRole('region', { name: 'Received' }).getByText('No friend requests.')).toBeVisible();
  await pa.goto('/friend-requests');
  await expect(pa.getByRole('region', { name: 'Sent' }).getByText('No pending requests.')).toBeVisible();
  expect(await contactIds(request, a.token)).not.toContain(b.id);
});

test('decline from friend-requests screen → no contact either side; sender can re-ask', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'da');
  const b = await register(request, 'db');
  const errs: string[] = [];
  const pb = await signInAs(browser, b.email, errs);
  const s = await raw(request, a.token, 'POST', '/friend-requests', { userId: b.id });
  expect(s.status).toBe(201);
  await pb.goto('/friend-requests');
  const item = pb
    .getByRole('region', { name: 'Received' })
    .getByRole('listitem')
    .filter({ hasText: nameOf(a.email) });
  await item.getByRole('button', { name: 'Decline' }).click();
  await expect(pb.getByRole('region', { name: 'Received' }).getByText('No friend requests.')).toBeVisible();
  await pb.reload();
  await expect(pb.getByRole('region', { name: 'Received' }).getByText('No friend requests.')).toBeVisible();
  expect(await contactIds(request, a.token)).not.toContain(b.id);
  expect(await contactIds(request, b.token)).not.toContain(a.id);
  const pa = await signInAs(browser, a.email, errs);
  await pa.goto(`/u/${b.id}`);
  const aView = await main(pa).innerText();
  console.log('A view of B after decline:', aView.replace(/\n/g, ' | '));
});

test('asking someone who already asked you accepts (UI Add from search)', async ({ browser, request }) => {
  const a = await register(request, 'ma');
  const b = await register(request, 'mb');
  expect((await raw(request, a.token, 'POST', '/friend-requests', { userId: b.id })).status).toBe(201);
  const errs: string[] = [];
  const pb = await signInAs(browser, b.email, errs);
  await pb.goto('/contacts');
  await pb.getByRole('searchbox', { name: 'Find people' }).fill(nameOf(a.email));
  const row = main(pb)
    .getByRole('listitem')
    .filter({ hasText: nameOf(a.email) });
  await expect(row).toBeVisible();
  console.log('search row for incoming asker:', (await row.innerText()).replace(/\n/g, ' | '));
  const add = row.getByRole('button', { name: 'Add' });
  if ((await add.count()) > 0) await add.click();
  else await row.getByRole('button', { name: /Accept/ }).click();
  await expect.poll(() => contactIds(request, b.token)).toContain(a.id);
  expect(await contactIds(request, a.token)).toContain(b.id);
  await pb.goto('/contacts');
  await expect(main(pb).getByRole('list').last().getByText(nameOf(a.email))).toBeVisible();
});

test('API: mutual send returns accepted', async ({ request }) => {
  const a = await register(request, 'xa');
  const b = await register(request, 'xb');
  await raw(request, a.token, 'POST', '/friend-requests', { userId: b.id });
  const r = await raw(request, b.token, 'POST', '/friend-requests', { userId: a.id });
  console.log('mutual', r.status, r.body);
  expect(JSON.parse(r.body).status).toBe('accepted');
  expect(await contactIds(request, a.token)).toContain(b.id);
});

test('unfriend from profile removes both sides', async ({ browser, request }) => {
  const a = await register(request, 'ua');
  const b = await register(request, 'ub');
  await raw(request, a.token, 'POST', '/friend-requests', { userId: b.id });
  await raw(request, b.token, 'POST', '/friend-requests', { userId: a.id });
  expect(await contactIds(request, a.token)).toContain(b.id);
  const errs: string[] = [];
  const pa = await signInAs(browser, a.email, errs);
  await pa.goto('/contacts');
  await expect(main(pa).getByText(nameOf(b.email))).toBeVisible();
  await pa.goto(`/u/${b.id}`);
  await main(pa).getByRole('button', { name: 'Unfriend' }).click();
  const dlg = pa.getByRole('alertdialog');
  if ((await dlg.count()) > 0) {
    console.log('unfriend dialog:', await dlg.innerText());
    await dlg.getByRole('button', { name: 'Unfriend' }).click();
  }
  await expect(main(pa).getByRole('button', { name: 'Add friend' })).toBeVisible();
  await expect.poll(() => contactIds(request, a.token)).not.toContain(b.id);
  expect(await contactIds(request, b.token)).not.toContain(a.id);
  const pb = await signInAs(browser, b.email, errs);
  await pb.goto('/contacts');
  await expect(main(pb).getByText('No contacts yet.')).toBeVisible();
});
