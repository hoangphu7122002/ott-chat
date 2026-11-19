import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { conversationRows, thread } from '@e2e/support/fixtures';
import { bubble, retract } from './ui-support';
import { AN, BINH, CHI, devSignIn, logMutation, onlyOnDev, runTag } from './bug-dev-support';
import type { Dev } from './bug-dev-support';

/**
 * QA bug sheet against the DEPLOYED dev stack — the cases the local stack cannot prove
 * (server push, presence, the real call relay) plus quick re-checks of the rest.
 * Seed accounts only (an, binh, chi), no sign-ups; see `bug-dev-support.ts` for the rules and the
 * command. NOT RUN by the author of this file when it was written (the permission system refused
 * to let the agent reach dev): the first run is the user's, and these selectors are the local
 * specs' selectors, which are known good.
 *
 * Starting state they assume (and leave): an and binh are friends with a direct conversation; an has a
 * pending request to chi. Tests that change friendships restore them in `finally`.
 * BUG-011 is not here: it needs an admin account and none is in the repo's docs or seeds.
 */

onlyOnDev();
test.describe.configure({ mode: 'serial' });
test.use({
  launchOptions: {
    args: [
      '--lang=en-US',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
  },
});

const MEDIA = { permissions: ['camera', 'microphone'] };
const LIVE_MS = 15_000;

/** True when `a`'s contact list has `b`. */
async function friends(a: Dev, b: Dev): Promise<boolean> {
  const list = (await a.api.get('/contacts')) as { contactId: string }[] | { items: { contactId: string }[] };
  return (Array.isArray(list) ? list : list.items).some((c) => c.contactId === b.id);
}

/** The an–binh direct conversation (the open is idempotent: it returns the existing one). */
async function dm(a: Dev, b: Dev): Promise<string> {
  return ((await a.api.post('/conversations', { kind: 'direct', userId: b.id })) as { id: string }).id;
}

/** Dev's friendship copy in chat arrives by event (about a minute); wait until a direct can be opened. */
async function chatKnows(a: Dev, b: Dev): Promise<void> {
  await expect
    .poll(() => a.api.status('post', '/conversations', { kind: 'direct', userId: b.id }), {
      timeout: 120_000,
      intervals: [2_000, 5_000],
      message: 'chat never learned of the friendship',
    })
    .toBeLessThan(300);
}

/** Puts an and binh back to "friends" whatever state a test left them in. */
async function restoreFriends(a: Dev, b: Dev): Promise<void> {
  const blocked = a.api.status('delete', `/blocks/${b.id}`);
  await blocked; // idempotent; a no-op when nothing is blocked
  if (!(await friends(a, b))) {
    const incomingFromB = (await a.api.get('/friend-requests?direction=incoming')) as {
      id: string;
      other: { id: string };
    }[];
    const theirs = incomingFromB.find((r) => r.other.id === b.id);
    if (theirs !== undefined) {
      await a.api.post(`/friend-requests/${theirs.id}/accept`, {});
    } else {
      const sent = (await a.api.post('/friend-requests', { userId: b.id })) as { id: string };
      await b.api.post(`/friend-requests/${sent.id}/accept`, {});
    }
  }
  await chatKnows(a, b);
}

async function open(browser: Parameters<typeof devSignIn>[0], email: string, options = {}) {
  return devSignIn(browser, email, options);
}

test('[BUG-006] dev: searching for yourself shows no Message / Add on your own row', async ({ browser }) => {
  const an = await open(browser, AN);
  const me = (await an.api.get('/me')) as { displayName: string };
  await an.page.goto('/contacts');
  const answered = an.page.waitForResponse((r) => r.url().includes('/api/v1/users?q=') && r.ok());
  await an.page.getByRole('searchbox', { name: 'Find people' }).fill(me.displayName);
  await answered;
  await an.page.waitForTimeout(1_000);
  await an.page.screenshot({ path: 'dev-qa-shots/bug-006.png' });
  const own = an.page
    .getByRole('main')
    .getByRole('listitem')
    .filter({ has: an.page.locator(`a[href$="/u/${an.id}"]`) });
  await expect(own.getByRole('button', { name: /^message/i })).toHaveCount(0);
  await expect(own.getByRole('button', { name: 'Add' })).toHaveCount(0);
});

test('[BUG-001] dev: a non-friend (chi) cannot be opened as a direct conversation; no Message offered', async ({
  browser,
}) => {
  const an = await open(browser, AN);
  const chi = await open(browser, CHI);
  expect(await friends(an, chi), 'precondition: an and chi are not friends').toBe(false);
  // Probe: expected 403. (If the bug were present this would create a conversation — hence one probe only.)
  expect(await an.api.status('post', '/conversations', { kind: 'direct', userId: chi.id })).toBe(403);

  const chiName = ((await chi.api.get('/me')) as { displayName: string }).displayName;
  await an.page.goto('/contacts');
  await an.page.getByRole('searchbox', { name: 'Find people' }).fill(chiName);
  const row = an.page
    .getByRole('main')
    .getByRole('listitem')
    .filter({ has: an.page.locator(`a[href$="/u/${chi.id}"]`) });
  await expect(row).toBeVisible();
  await an.page.screenshot({ path: 'dev-qa-shots/bug-001.png' });
  await expect(row.getByRole('button', { name: /^message/i })).toHaveCount(0);
});

test('[BUG-013] dev: a failed message is still failed after reload (nothing reaches the server)', async ({
  browser,
}) => {
  const an = await open(browser, AN);
  const binh = await open(browser, BINH);
  const id = await dm(an, binh);
  const text = `${runTag()}-will-fail`;
  await an.page.route('**/api/v1/conversations/*/messages', async (route) => {
    if (route.request().method() === 'POST') await route.abort('failed');
    else await route.continue();
  });
  await an.page.goto(`/c/${id}`);
  await an.page.getByPlaceholder('Message').fill(text);
  await an.page.getByRole('button', { name: 'Send' }).click();
  await expect(thread(an.page).getByText('Failed to send')).toBeVisible({ timeout: 15_000 });
  await an.page.waitForTimeout(2_000);
  await an.page.reload();
  await expect(bubble(an.page, text)).toBeVisible({ timeout: 15_000 });
  await expect(thread(an.page).getByText('Failed to send')).toBeVisible();
  await expect(thread(an.page).getByRole('button', { name: 'Retry' })).toBeVisible();
  await an.page.waitForTimeout(3_000);
  await expect(thread(an.page).getByText('Sending…')).toHaveCount(0);
  await an.page.screenshot({ path: 'dev-qa-shots/bug-013.png' });
});

test('[BUG-009] dev: a retraction reaches the receiver and the retractor’s other device live', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const an = await open(browser, AN);
  const an2 = await open(browser, AN);
  const binh = await open(browser, BINH);
  const id = await dm(an, binh);
  const text = `${runTag()}-retract-me`;
  for (const d of [an, an2, binh]) await d.page.goto(`/c/${id}`);

  // Our own message, written through the UI; the push to the open threads is part of what is under test.
  logMutation('an', `UI send in ${id} (to be retracted)`);
  await an.page.getByPlaceholder('Message').fill(text);
  await an.page.getByRole('button', { name: 'Send' }).click();
  await expect(bubble(binh.page, text)).toBeVisible({ timeout: LIVE_MS });
  await expect(bubble(an2.page, text)).toBeVisible({ timeout: LIVE_MS });

  logMutation('an', `UI retract of the message above in ${id}`);
  await retract(an.page, text);
  await expect(bubble(binh.page, text), 'receiver must lose the text without a reload').toHaveCount(0, {
    timeout: LIVE_MS,
  });
  await expect(bubble(an2.page, text), 'other device must lose the text').toHaveCount(0, {
    timeout: LIVE_MS,
  });
  await expect(thread(binh.page).getByText('Message retracted').last()).toBeVisible();
  await binh.page.screenshot({ path: 'dev-qa-shots/bug-009-receiver.png' });
});

test('[BUG-008] dev: answering on web 1 stops the ringing on web 2 (same user, two browsers)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const web1 = await open(browser, AN, MEDIA);
  const web2 = await open(browser, AN, MEDIA);
  const caller = await open(browser, BINH, MEDIA);
  const id = await dm(caller, web1);
  for (const d of [web1, web2, caller]) {
    await d.page.goto(`/c/${id}`);
    await expect(d.page.getByTestId('call-video')).not.toHaveAttribute('aria-disabled', 'true', {
      timeout: 20_000,
    });
  }
  const incoming = (p: Page) => p.getByTestId('incoming-call');

  logMutation('binh', `video call to an in ${id} (leaves one call-log line in the thread)`);
  await caller.page.getByTestId('call-video').click();
  await expect(incoming(web1.page)).toBeVisible({ timeout: 20_000 });
  await expect(incoming(web2.page)).toBeVisible({ timeout: 20_000 });

  await web1.page.getByTestId('incoming-call-accept').click();
  await expect(web1.page.getByTestId('call-screen')).toHaveAttribute('data-phase', 'connected', {
    timeout: 45_000,
  });
  await expect(incoming(web2.page), 'web 2 must stop ringing').toBeHidden({ timeout: 10_000 });
  await web2.page.screenshot({ path: 'dev-qa-shots/bug-008-web2.png' });
  await caller.page.getByTestId('call-hangup').click();
});

test('[BUG-010] dev: delete a throwaway group from my list: gone for me, history not back, binh unaffected', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const an = await open(browser, AN);
  const binh = await open(browser, BINH);
  const name = `${runTag()}-delete-me`;
  logMutation('an', `create throwaway group ${name} (stays on binh's side unless an leaves)`);
  const group = (await an.api.post('/conversations', { kind: 'group', name, memberIds: [binh.id] })) as {
    id: string;
  };
  const old = `${name}-old`;
  const fresh = `${name}-new`;
  await an.api.post(`/conversations/${group.id}/messages`, {
    kind: 'text',
    body: old,
    clientMsgId: crypto.randomUUID(),
  });

  await an.page.goto('/');
  const row = conversationRows(an.page).filter({ hasText: name });
  await expect(row.first()).toBeVisible({ timeout: 15_000 });
  await row.first().hover();
  await row
    .first()
    .locator('xpath=ancestor::div[contains(@class,"group/row")]')
    .getByRole('button', { name: 'Conversation options' })
    .click();
  const remove = an.page.getByRole('menuitem', { name: /delete/i });
  await expect(remove).toBeVisible({ timeout: 5_000 });
  await remove.click();
  const confirm = an.page.getByRole('alertdialog').or(an.page.getByRole('dialog'));
  if (await confirm.isVisible().catch(() => false))
    await confirm.getByRole('button', { name: /delete/i }).click();
  await expect(conversationRows(an.page).filter({ hasText: name })).toHaveCount(0);
  await an.page.reload();
  await expect(conversationRows(an.page).filter({ hasText: name })).toHaveCount(0);

  await binh.page.goto(`/c/${group.id}`);
  await expect(bubble(binh.page, old)).toBeVisible();
  await binh.api.post(`/conversations/${group.id}/messages`, {
    kind: 'text',
    body: fresh,
    clientMsgId: crypto.randomUUID(),
  });
  await an.page.reload();
  await expect(conversationRows(an.page).filter({ hasText: fresh })).toBeVisible({ timeout: 20_000 });
  await an.page.goto(`/c/${group.id}`);
  await expect(bubble(an.page, fresh)).toBeVisible();
  await expect(bubble(an.page, old)).toHaveCount(0);
  await an.page.screenshot({ path: 'dev-qa-shots/bug-010.png' });
  // Tidy up what we made: an leaves the throwaway group.
  await an.api.del(`/conversations/${group.id}/members/${an.id}`);
});

test('[BUG-012] dev: after a block, typing and "Active now" stop both ways (then unblock and re-friend)', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const an = await open(browser, AN);
  const binh = await open(browser, BINH);
  const id = await dm(an, binh);
  const typing = (p: Page) => thread(p).getByTitle('Someone is typing…');
  const typeWatch = async (typist: Dev, watcher: Dev, ms: number): Promise<boolean> => {
    const box = typist.page.getByPlaceholder('Message');
    await box.click();
    let on = true;
    const done = (async () => {
      for (let i = 0; i < ms / 300; i++) {
        await box.pressSequentially('x');
        await typist.page.waitForTimeout(300);
      }
      on = false;
    })();
    let seen = false;
    while (on) {
      if ((await typing(watcher.page).count()) > 0) seen = true;
      await watcher.page.waitForTimeout(150);
    }
    await done;
    await box.fill('');
    return seen;
  };
  try {
    for (const d of [an, binh]) await d.page.goto(`/c/${id}`);
    // Controls on the real stack: friends see presence and typing.
    await expect(thread(an.page).getByText('Active now')).toBeVisible({ timeout: 30_000 });
    expect(await typeWatch(binh, an, 3_000), 'control: typing shows before the block').toBe(true);

    logMutation('an', `BLOCK binh (ends the friendship; restored in finally)`);
    await an.api.put(`/blocks/${binh.id}`, {});
    await expect
      .poll(
        () =>
          binh.api.status('post', `/conversations/${id}/messages`, {
            clientMsgId: crypto.randomUUID(),
            kind: 'text',
            body: 'probe',
          }),
        { timeout: 120_000, intervals: [2_000, 5_000] },
      )
      .toBe(403);
    await an.page.waitForTimeout(6_000);
    expect(await typeWatch(binh, an, 4_000), 'an must not see "binh is typing"').toBe(false);
    expect(await typeWatch(an, binh, 4_000), 'binh must not see "an is typing"').toBe(false);
    await an.page.reload();
    await binh.page.reload();
    await an.page.waitForTimeout(4_000);
    await an.page.screenshot({ path: 'dev-qa-shots/bug-012-an.png' });
    await expect(thread(an.page).getByText('Active now')).toHaveCount(0);
    await expect(thread(binh.page).getByText('Active now')).toHaveCount(0);
  } finally {
    await restoreFriends(an, binh);
  }
});

test('[BUG-004][BUG-005] dev: accept shows on the sender live; a stale accept after cancel+resend recovers (then re-friend)', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const an = await open(browser, AN);
  const binh = await open(browser, BINH);
  try {
    // ── BUG-004: unfriend, an asks from binh's profile, binh accepts in the other browser. ──
    logMutation('an', 'UNFRIEND binh (restored in finally)');
    await an.api.del(`/friends/${binh.id}`);
    await an.page.goto(`/u/${binh.id}`);
    await an.page.getByRole('main').getByRole('button', { name: 'Add friend' }).click();
    await expect(an.page.getByRole('main').getByText('Friend request sent')).toBeVisible();
    await binh.page.goto('/friend-requests');
    const anName = ((await an.api.get('/me')) as { displayName: string }).displayName;
    await binh.page
      .getByRole('region', { name: 'Received' })
      .getByRole('listitem')
      .filter({ hasText: anName })
      .getByRole('button', { name: 'Accept' })
      .click();
    await expect(an.page.getByRole('main').getByRole('button', { name: 'Unfriend' })).toBeVisible({
      timeout: 30_000,
    });
    await an.page.screenshot({ path: 'dev-qa-shots/bug-004.png' });

    // ── BUG-005: unfriend again; an asks (X); binh has the list open; an cancels and asks again (Y); binh accepts the old row. ──
    await an.api.del(`/friends/${binh.id}`);
    const first = (await an.api.post('/friend-requests', { userId: binh.id })) as { id: string };
    await binh.page.goto('/friend-requests');
    const row = binh.page
      .getByRole('region', { name: 'Received' })
      .getByRole('listitem')
      .filter({ hasText: anName });
    await expect(row).toBeVisible();
    await an.api.post(`/friend-requests/${first.id}/cancel`, {});
    await an.api.post('/friend-requests', { userId: binh.id });
    await expect
      .poll(
        async () => {
          if (await friends(binh, an)) return true;
          const accept = row.getByRole('button', { name: 'Accept' });
          if (await accept.isVisible()) await accept.click({ timeout: 2_000 }).catch(() => undefined);
          await binh.page.waitForTimeout(2_000);
          return friends(binh, an);
        },
        { timeout: 40_000, message: 'binh could not accept the current request from the open screen' },
      )
      .toBe(true);
    await binh.page.screenshot({ path: 'dev-qa-shots/bug-005.png' });
    await expect(binh.page.getByText(/no longer pending/i)).toHaveCount(0);
  } finally {
    await restoreFriends(an, binh);
  }
});
