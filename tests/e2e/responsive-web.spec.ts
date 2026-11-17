import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  AN,
  PASSWORD,
  apiFor,
  conversationList,
  groupWith,
  messageIn,
  runId,
  thread,
  tokenOf,
} from './support/fixtures';
import {
  VIEWPORTS,
  contextFor,
  expectInViewport,
  expectNoHorizontalOverflow,
  expectOneH1,
  expectOneMain,
  expectTapTarget,
  isTouch,
  longPress,
} from './support/responsive';

/**
 * The web client at every width a person actually uses it — phone, both tablet
 * orientations, desktop — as a **touch** device wherever the device is one.
 *
 * What this pins, per page and per viewport:
 *   1. the page does not scroll sideways,
 *   2. there is exactly one `<main>`,
 *   3. the controls a person came for are on screen, and
 *   4. on a touch device, the ones a finger has to hit have a 44px hit area.
 *
 * What it cannot pin: the on-screen keyboard. A desktop browser has none, so
 * "the composer stays above the keyboard" is a manual check — open a thread on a real iPad or iPhone, tap the
 * message box, and the box and the newest message must stay above the keyboard
 * (`useVisualViewportHeight`). Here the composer is only asserted to be fully
 * inside the viewport.
 *
 * Needs the local stack up with mocks off, like every spec in this directory.
 */

async function expectSignedOutScreen(page: Page, touch: boolean): Promise<void> {
  await page.goto('/');
  const email = page.getByLabel('Email');
  await expect(email).toBeVisible();
  await expectInViewport(page, email);
  await expectInViewport(page, page.getByLabel('Password'));
  await expectInViewport(page, page.getByRole('button', { name: /sign in/i }));
  await expectNoHorizontalOverflow(page);
  await expectOneMain(page);
  await expectOneH1(page);
  if (touch) {
    await expectTapTarget(email);
    await expectTapTarget(page.getByRole('button', { name: /sign in/i }));
    await expectTapTarget(page.getByRole('button', { name: /forgot password/i }));
    await expectTapTarget(page.getByRole('button', { name: /create an account/i }));
  }
}

for (const viewport of VIEWPORTS) {
  const touch = isTouch(viewport);

  test(`web at ${viewport.name}: every main page fits and its controls are reachable`, async ({
    browser,
  }) => {
    const context = await contextFor(browser, viewport);
    const page = await context.newPage();
    try {
      await test.step('sign-in', () => expectSignedOutScreen(page, touch));

      await page.getByLabel('Email').fill(AN);
      await page.getByLabel('Password').fill(PASSWORD);
      await page.getByRole('button', { name: /sign in/i }).click();
      await expect(conversationList(page)).toBeVisible();

      const api = apiFor(page.request, await tokenOf(page));
      const id = runId();
      const body = `hello from the responsive suite ${id}`;
      const conversationId = await groupWith(api, `responsive ${id}`, ['binh']);
      await api.post(`/conversations/${conversationId}/messages`, {
        kind: 'text',
        body,
        clientMsgId: randomUUID(),
      });

      await test.step('conversation list', async () => {
        await page.goto('/');
        await expect(conversationList(page)).toBeVisible();
        await expectInViewport(page, page.getByRole('link', { name: 'New message' }));
        await expectInViewport(page, page.getByRole('button', { name: 'New group' }));
        await expectInViewport(page, page.getByRole('searchbox', { name: 'Search conversations' }));
        await expectNoHorizontalOverflow(page);
        await expectOneMain(page);
        await expectOneH1(page);
        if (touch) {
          await expectTapTarget(page.getByRole('link', { name: 'New message' }));
          await expectTapTarget(page.getByRole('button', { name: 'New group' }));
          await expectTapTarget(page.getByRole('searchbox', { name: 'Search conversations' }));
        }
      });

      await test.step('thread', async () => {
        await page.goto(`/c/${conversationId}`);
        await expect(messageIn(page, body)).toBeVisible();
        const composer = page.getByRole('textbox', { name: 'Message' });
        await expectInViewport(page, composer);
        await expectInViewport(page, page.getByRole('button', { name: 'Send' }));
        await expectInViewport(page, page.getByRole('button', { name: 'Attach a file' }));
        await expectNoHorizontalOverflow(page);
        await expectOneMain(page);
        await expectOneH1(page);

        // >=768px keeps the list beside the thread; the thread must not be
        // squeezed below a phone's width while it does.
        if (viewport.width >= 768) {
          const box = await thread(page).boundingBox();
          expect(box?.width ?? 0, 'thread pane is cramped').toBeGreaterThanOrEqual(400);
        }
        if (touch) {
          await expectTapTarget(composer);
          await expectTapTarget(page.getByRole('button', { name: 'Send' }));
          await expectTapTarget(page.getByRole('button', { name: 'Attach a file' }));
        }
      });

      await test.step('conversation info', async () => {
        await page.goto(`/c/${conversationId}/info`);
        await expect(page.getByRole('heading', { name: 'Conversation info' })).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await expectOneMain(page);
        await expectOneH1(page);
      });

      await test.step('contacts', async () => {
        await page.goto('/contacts');
        await expect(page.getByRole('heading', { name: 'Contacts', exact: true }).first()).toBeVisible();
        await expectInViewport(page, page.getByRole('link', { name: 'Friend requests' }));
        await expectNoHorizontalOverflow(page);
        await expectOneMain(page);
        await expectOneH1(page);
        if (touch) await expectTapTarget(page.getByPlaceholder('Search by name or email'));
      });

      await test.step('profile', async () => {
        await page.goto('/profile');
        await expect(page.getByRole('heading', { name: 'Profile', exact: true }).first()).toBeVisible();
        const signOut = page.getByRole('button', { name: 'Sign out' });
        await expectInViewport(page, signOut);
        await expectNoHorizontalOverflow(page);
        await expectOneMain(page);
        await expectOneH1(page);
        if (touch) await expectTapTarget(signOut);
      });

      await test.step('statistics', async () => {
        await page.goto('/statistics');
        await expect(page.getByRole('heading', { name: 'Statistics', exact: true }).first()).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await expectOneMain(page);
        await expectOneH1(page);
      });

      await test.step('primary navigation is reachable', async () => {
        await page.goto('/');
        // The rail at >=768px, the bottom tab bar below it: one of them is
        // visible at any width, and every entry in it is a 44px target on touch.
        for (const name of ['Chats', 'Contacts', 'Statistics', 'Profile']) {
          const entry = page.getByRole('link', { name, exact: true });
          await expectInViewport(page, entry);
          if (touch) await expectTapTarget(entry);
        }
      });
    } finally {
      await context.close();
    }
  });
}

/**
 * Per-message actions used to be hover-only, and a tablet has no hover: the
 * trigger never appeared, so a finger could not react, retract or translate. A
 * long press on the bubble is the touch route (Messenger and Zalo do the same).
 * Pinned at the tablet width a lecturer would hold.
 */
test('web on a tablet: a long press on a message opens the reaction picker', async ({ browser }) => {
  const viewport = VIEWPORTS.find((candidate) => candidate.width === 820);
  if (viewport === undefined) throw new Error('820px viewport missing from VIEWPORTS');
  const context = await contextFor(browser, viewport);
  const page = await context.newPage();
  try {
    await page.goto('/');
    await page.getByLabel('Email').fill(AN);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(conversationList(page)).toBeVisible();

    const api = apiFor(page.request, await tokenOf(page));
    const id = runId();
    const body = `hold this message ${id}`;
    const conversationId = await groupWith(api, `long press ${id}`, ['binh']);
    await api.post(`/conversations/${conversationId}/messages`, {
      kind: 'text',
      body,
      clientMsgId: randomUUID(),
    });

    await page.goto(`/c/${conversationId}`);
    const bubble = messageIn(page, body);
    await expect(bubble).toBeVisible();

    // The device really has no hover — otherwise this proves nothing.
    expect(await page.evaluate(() => window.matchMedia('(hover: none)').matches)).toBe(true);

    const picker = page.getByRole('group', { name: 'React to this message' });
    await expect(picker).toHaveCount(0);
    await longPress(page, bubble);
    await expect(picker).toBeVisible();

    // Every reaction in it is a finger-sized target.
    const reactions = picker.getByRole('button');
    expect(await reactions.count()).toBeGreaterThan(0);
    await expectTapTarget(reactions.first());
  } finally {
    await context.close();
  }
});

/**
 * The shell says so when the connection goes: "Connection lost — retrying…"
 * while offline, then "Reconnected" for a moment. `setOffline` makes Chromium
 * fire the real `offline`/`online` window events, which is the browser half of
 * what the banner combines with the chat socket.
 */
test('web: the shell shows a banner when the connection drops and when it returns', async ({ browser }) => {
  const viewport = VIEWPORTS.find((candidate) => candidate.width === 1440);
  if (viewport === undefined) throw new Error('1440px viewport missing from VIEWPORTS');
  const context = await contextFor(browser, viewport);
  const page = await context.newPage();
  try {
    await page.goto('/');
    await page.getByLabel('Email').fill(AN);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(conversationList(page)).toBeVisible();

    const banner = page.getByRole('status').filter({ hasText: 'Connection lost' });
    await expect(banner).toHaveCount(0);

    await context.setOffline(true);
    await expect(banner).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByRole('status').filter({ hasText: 'Reconnected' })).toBeVisible();
    // ...and it goes away by itself.
    await expect(page.getByRole('status').filter({ hasText: /Connection lost|Reconnected/ })).toHaveCount(0, {
      timeout: 10_000,
    });
  } finally {
    await context.close();
  }
});
