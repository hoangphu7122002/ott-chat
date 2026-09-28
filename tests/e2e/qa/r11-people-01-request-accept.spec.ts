import { test, expect } from '@playwright/test';
import { register, signInAs, contactIds, raw, main } from './r11-people-support';

test.describe('r11 people — friend request send → badge → accept (D-120, FR-1.6)', () => {
  test('send from search; recipient sees badge + request; accept; both see each other in contacts', async ({
    browser,
    request,
  }) => {
    const a = await register(request, 'fa');
    const b = await register(request, 'fb');
    const errs: string[] = [];
    const pa = await signInAs(browser, a.email, errs);
    const pb = await signInAs(browser, b.email, errs);
    const bName = b.email.split('@')[0]!;
    const aName = a.email.split('@')[0]!;

    // A: search B on /contacts, press Add
    await pa.goto('/contacts');
    await pa.getByRole('searchbox', { name: 'Find people' }).fill(bName);
    const row = main(pa).getByRole('listitem').filter({ hasText: bName });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Add' }).click();
    await expect(row.getByText('Request sent')).toBeVisible();

    // D-120: no contact before acceptance — both sides, API and UI
    expect(await contactIds(request, a.token)).not.toContain(b.id);
    expect(await contactIds(request, b.token)).not.toContain(a.id);
    await pa.goto('/contacts');
    await expect(main(pa).getByRole('heading', { name: 'Your contacts' })).toBeVisible();
    await expect(main(pa).getByText('No contacts yet.')).toBeVisible();

    // A: outgoing list shows B
    await pa.goto('/friend-requests');
    await expect(pa.getByRole('region', { name: 'Sent' }).getByText(bName)).toBeVisible();

    // B: incoming badge somewhere in the shell without navigating to friend-requests
    await pb.goto('/');
    await pb.waitForTimeout(1500);
    const badgeHome = await pb.getByText(/1 new friend request/).count();
    await pb.goto('/contacts');
    const badge = pb.getByText(/1 new friend request/);
    await expect(badge.first()).toBeVisible({ timeout: 10000 });
    console.log('badge visible on / (without visiting contacts):', badgeHome > 0);
    await pb.screenshot({ path: 'test-results/r11-people-01-badge.png' });

    await pb.goto('/friend-requests');
    const incoming = pb
      .getByRole('region', { name: 'Received' })
      .getByRole('listitem')
      .filter({ hasText: aName });
    await expect(incoming).toBeVisible();
    await incoming.getByRole('button', { name: 'Accept' }).click();

    // both sides now contacts
    await expect.poll(() => contactIds(request, b.token)).toContain(a.id);
    expect(await contactIds(request, a.token)).toContain(b.id);
    await pb.goto('/contacts');
    await expect(main(pb).getByText(aName)).toBeVisible();
    await pa.reload();
    await pa.goto('/contacts');
    await expect(main(pa).getByText(bName)).toBeVisible();
    // badge gone
    await expect(pb.getByText(/new friend request/)).toHaveCount(0);

    // profile state
    await pa.goto(`/u/${b.id}`);
    await expect(main(pa).getByText('Friends', { exact: true })).toBeVisible();
    await expect(main(pa).getByRole('button', { name: 'Message' })).toBeVisible();
    await expect(main(pa).getByRole('button', { name: 'Unfriend' })).toBeVisible();
    await expect(main(pa).getByRole('button', { name: 'Block' })).toBeVisible();
    await expect(main(pa).getByRole('button', { name: 'Add friend' })).toHaveCount(0);
    console.log('errs', errs);
    void raw;
  });

  test('legacy POST /contacts does not create a contact without acceptance (D-120)', async ({ request }) => {
    const a = await register(request, 'la');
    const b = await register(request, 'lb');
    const r = await raw(request, a.token, 'POST', '/contacts', { contactId: b.id });
    console.log('POST /contacts', r.status, r.body);
    expect(await contactIds(request, a.token)).not.toContain(b.id);
    expect(await contactIds(request, b.token)).not.toContain(a.id);
  });
});
