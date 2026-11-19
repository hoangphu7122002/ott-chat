import { expect, test } from '@playwright/test';
import { mainOf, nameOf, openAs, person } from './bug-support';

/**
 * QA bug sheet — BUG-004 (accept is not live for the sender) and BUG-005 (a
 * cancelled-then-resent request leaves the receiver's open screen stuck on the old id).
 * Two browser contexts are the two people. See `bug-support.ts`.
 */

/** The bug sheet allows up to 30 s for the sender's screen to catch up (it asks for 2 s). */
const LIVE_MS = 30_000;

test.describe('friend requests, two browsers', () => {
  // A 30 s wait for the live update sits inside the test, so the default 30 s budget is too small.
  test.describe.configure({ timeout: 90_000 });

  test('[BUG-004] sender’s view of the receiver’s profile turns into "Friends" without reloading, after the receiver accepts', async ({
    browser,
    request,
  }) => {
    const a = await person(request, 'b4a');
    const b = await person(request, 'b4b');
    const pa = (await openAs(browser, a.email)).page;
    const pb = (await openAs(browser, b.email)).page;

    // A asks from B's profile and stays on that screen.
    await pa.goto(`/u/${b.id}`);
    await mainOf(pa).getByRole('button', { name: 'Add friend' }).click();
    await expect(mainOf(pa).getByText('Friend request sent')).toBeVisible();

    // B accepts, in the other browser, from the friend-requests screen.
    await pb.goto('/friend-requests');
    const incoming = pb
      .getByRole('region', { name: 'Received' })
      .getByRole('listitem')
      .filter({ hasText: nameOf(a.email) });
    await incoming.getByRole('button', { name: 'Accept' }).click();
    await expect(pb.getByRole('region', { name: 'Received' }).getByText('No friend requests.')).toBeVisible();

    // A's tab: no reload, no navigation. Expected: the stale "request sent" state goes away by itself.
    // ("Friends" alone is also the Contacts sidebar link, so the profile's own friend-only action is the signal.)
    await expect(mainOf(pa).getByRole('button', { name: 'Unfriend' })).toBeVisible({ timeout: LIVE_MS });
    await expect(mainOf(pa).getByRole('button', { name: 'Cancel request' })).toHaveCount(0);
  });

  test('[BUG-004] sender’s Contacts list gains the receiver without reloading', async ({
    browser,
    request,
  }) => {
    const a = await person(request, 'b4ca');
    const b = await person(request, 'b4cb');
    await a.api.post('/friend-requests', { userId: b.id });
    const pa = (await openAs(browser, a.email)).page;
    const pb = (await openAs(browser, b.email)).page;

    // A is looking at an (empty) contacts list.
    await pa.goto('/contacts');
    await expect(mainOf(pa).getByText('No contacts yet.')).toBeVisible();

    await pb.goto('/friend-requests');
    await pb
      .getByRole('region', { name: 'Received' })
      .getByRole('listitem')
      .filter({ hasText: nameOf(a.email) })
      .getByRole('button', { name: 'Accept' })
      .click();
    await expect(pb.getByRole('region', { name: 'Received' }).getByText('No friend requests.')).toBeVisible();

    await expect(
      mainOf(pa).getByRole('region', { name: 'Your contacts' }).getByText(nameOf(b.email)),
    ).toBeVisible({ timeout: LIVE_MS });
  });

  test('[BUG-005] receiver accepts a request that was cancelled and re-sent: the stale row recovers', async ({
    browser,
    request,
  }) => {
    const a = await person(request, 'b5a');
    const b = await person(request, 'b5b');

    // 1. A asks (id X). 2. B opens the list and leaves it as is.
    const first = (await a.api.post('/friend-requests', { userId: b.id })) as { id: string };
    const pb = (await openAs(browser, b.email)).page;
    await pb.goto('/friend-requests');
    const received = pb.getByRole('region', { name: 'Received' });
    const row = received.getByRole('listitem').filter({ hasText: nameOf(a.email) });
    await expect(row).toBeVisible();

    // 3. A cancels. 4. A asks again: the server makes a new row (id Y).
    await a.api.post(`/friend-requests/${first.id}/cancel`, {});
    const second = (await a.api.post('/friend-requests', { userId: b.id })) as { id: string };
    expect(second.id, 'precondition: a resend is a new request, not the old id').not.toBe(first.id);

    // 5. B presses Accept on whatever the screen shows. Expected: it works, or the screen
    // repairs itself so that pressing again does. It must never stay stuck on a dead row.
    const friends = async (): Promise<boolean> => {
      const list = (await b.api.get('/contacts')) as
        { contactId: string }[] | { items: { contactId: string }[] };
      const items = Array.isArray(list) ? list : list.items;
      return items.some((c) => c.contactId === a.id);
    };
    await expect
      .poll(
        async () => {
          if (await friends()) return true;
          const accept = row.getByRole('button', { name: 'Accept' });
          if (await accept.isVisible()) await accept.click({ timeout: 2000 }).catch(() => undefined);
          await pb.waitForTimeout(1500);
          return friends();
        },
        { timeout: 20_000, message: 'B could not accept the current pending request from the open screen' },
      )
      .toBe(true);

    // No raw server sentence is left on screen either.
    await expect(pb.getByText(/no longer pending/i)).toHaveCount(0);
  });
});
