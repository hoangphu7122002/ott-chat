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
  showPasswordForm,
  usePasswordLink,
} from './support/fixtures';
import {
  SCHEMES,
  VIEWPORTS,
  contextFor,
  expectInViewport,
  expectNoHorizontalOverflow,
  expectNoSkippedHeadings,
  expectOneH1,
  expectOneMain,
  expectScheme,
  expectTapTarget,
  GUTTERS_PX,
  RAIL_PX,
  TWO_PANE_PX,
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
  // Screen 1 of the email-first flow: an address, Continue, and the way to a password.
  const email = page.getByLabel('Email');
  await expect(email).toBeVisible();
  await expectInViewport(page, email);
  await expectInViewport(page, page.getByRole('button', { name: 'Continue', exact: true }));
  await expectInViewport(page, usePasswordLink(page));
  await expectNoHorizontalOverflow(page);
  await expectOneMain(page);
  await expectOneH1(page);
  if (touch) {
    await expectTapTarget(email);
    await expectTapTarget(page.getByRole('button', { name: 'Continue', exact: true }));
    await expectTapTarget(usePasswordLink(page));
  }
  // The password form, reached from it.
  await showPasswordForm(page);
  await expectInViewport(page, page.getByLabel('Password'));
  await expectInViewport(page, page.getByRole('button', { name: /sign in/i }));
  await expectNoHorizontalOverflow(page);
  await expectOneMain(page);
  await expectOneH1(page);
  if (touch) {
    await expectTapTarget(page.getByRole('button', { name: /sign in/i }));
    await expectTapTarget(page.getByRole('button', { name: /forgot password/i }));
  }
}

for (const scheme of SCHEMES) {
  for (const viewport of VIEWPORTS) {
    const touch = isTouch(viewport);

    test(`web at ${viewport.name} in ${scheme} mode: every main page fits and its controls are reachable`, async ({
      browser,
    }) => {
      const context = await contextFor(browser, viewport, scheme);
      const page = await context.newPage();
      try {
        await test.step('sign-in', () => expectSignedOutScreen(page, touch));
        await expectScheme(page, scheme);

        await showPasswordForm(page);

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

        // The pane the page sits in, not the viewport, decides the layout.
        const contactsTwoPane = viewport.width - RAIL_PX >= TWO_PANE_PX;
        const settingsTwoPane = viewport.width - RAIL_PX - GUTTERS_PX >= TWO_PANE_PX;
        const myId = JSON.parse(
          Buffer.from((await tokenOf(page)).split('.')[1] ?? '', 'base64url').toString('utf8'),
        ).sub as string;

        await test.step('contacts', async () => {
          await page.goto('/contacts');
          await expect(page.getByRole('heading', { name: 'Contacts', exact: true }).first()).toBeVisible();
          await expectInViewport(page, page.getByRole('link', { name: 'Friend requests' }));
          await expectInViewport(page, page.getByRole('searchbox', { name: 'Find people' }));
          await expectNoHorizontalOverflow(page);
          await expectOneMain(page);
          await expectOneH1(page);
          await expectNoSkippedHeadings(page);
          if (touch) await expectTapTarget(page.getByPlaceholder('Search by name or email'));

          // Two panes only where the pane is wide enough: the list always, and
          // "Select a contact" beside it only then.
          const prompt = page.getByText('Select a contact', { exact: true });
          if (contactsTwoPane) {
            await expect(prompt).toBeVisible();
            const list = await page.getByRole('complementary', { name: 'Contacts' }).boundingBox();
            expect(list?.width ?? 0, 'list pane width').toBeGreaterThanOrEqual(300);
            expect(list?.width ?? 0, 'list pane width').toBeLessThanOrEqual(380);
            const detail = await prompt.boundingBox();
            expect(detail?.x ?? 0, 'the prompt sits to the right of the list').toBeGreaterThan(
              (list?.x ?? 0) + (list?.width ?? 0),
            );
          } else {
            await expect(prompt).toBeHidden();
          }
        });

        await test.step('contacts: a person and the inbox deep-link into the same frame', async () => {
          await page.goto(`/u/${myId}`);
          await expect(page.getByRole('heading', { level: 2 })).toBeVisible();
          await expect(page.getByText('This is you.')).toBeVisible();
          await expectNoHorizontalOverflow(page);
          await expectOneMain(page);
          await expectOneH1(page);
          await expectNoSkippedHeadings(page);
          const back = page.getByRole('link', { name: 'Back to contacts' });
          const friendsLink = page.getByRole('link', { name: 'Friends', exact: true });
          if (contactsTwoPane) {
            await expect(friendsLink).toBeVisible();
            await expect(back).toBeHidden();
          } else {
            await expect(friendsLink).toBeHidden();
            await expect(back).toBeVisible();
            if (touch) await expectTapTarget(back);
            await back.click();
            await expect(page).toHaveURL(/\/contacts$/);
            await expect(page.getByRole('searchbox', { name: 'Find people' })).toBeVisible();
            await page.goBack();
            await expect(page).toHaveURL(new RegExp(`/u/${myId}$`));
          }

          for (const path of ['/friend-requests', '/contacts/requests']) {
            await page.goto(path);
            await expect(page.getByRole('region', { name: 'Received' })).toBeVisible();
            await expectNoHorizontalOverflow(page);
            await expectOneMain(page);
            await expectOneH1(page);
            await expectNoSkippedHeadings(page);
            if (contactsTwoPane) {
              await expect(page.getByRole('searchbox', { name: 'Find people' })).toBeVisible();
            } else {
              await expect(page.getByRole('searchbox', { name: 'Find people' })).toBeHidden();
            }
          }
        });

        await test.step('profile', async () => {
          await page.goto('/profile');
          await expect(page.getByRole('heading', { name: 'Profile', exact: true }).first()).toBeVisible();
          const signOut = page.getByRole('button', { name: 'Sign out' });
          await expectInViewport(page, signOut);
          await expectNoHorizontalOverflow(page);
          await expectOneMain(page);
          await expectOneH1(page);
          await expectNoSkippedHeadings(page);
          if (touch) await expectTapTarget(signOut);

          // ONE hero: a single avatar, one Change photo, the language beside the theme.
          await expect(page.getByLabel('Your avatar')).toHaveCount(1);
          await expect(page.getByRole('button', { name: 'Change photo' })).toHaveCount(1);
          const sectionNav = page.getByRole('navigation', { name: 'Settings sections' });
          if (settingsTwoPane) {
            await expect(sectionNav).toBeVisible();
            await sectionNav.getByRole('button', { name: 'Security' }).click();
            await expect(page.getByRole('heading', { name: 'Security', level: 2 })).toBeInViewport();
          } else {
            await expect(sectionNav).toBeHidden();
          }
          await expect(page.getByRole('group', { name: 'Language' })).toBeAttached();
          await expect(page.getByRole('group', { name: 'Theme' })).toBeAttached();
        });

        await test.step('statistics', async () => {
          await page.goto('/statistics');
          await expect(page.getByRole('heading', { name: 'Statistics', exact: true }).first()).toBeVisible();
          await expectNoHorizontalOverflow(page);
          await expectOneMain(page);
          await expectOneH1(page);
          await expectNoSkippedHeadings(page);
          // Charts side by side only from 48rem of pane; below, one column. The
          // figures arrive asynchronously (and a quiet account shows one sentence
          // instead), so the grid is only measured when the charts are there.
          const line = page.getByRole('heading', { name: 'Your messages per day' });
          const kinds = page.getByRole('heading', { name: 'Your activity by content type' });
          await expect(line.or(page.getByText('No activity in this period'))).toBeVisible();
          if ((await line.count()) > 0) {
            const [first, second] = [await line.boundingBox(), await kinds.boundingBox()];
            if (settingsTwoPane) {
              expect(Math.abs((first?.y ?? 0) - (second?.y ?? 1)), 'charts share a row').toBeLessThan(2);
            } else {
              expect(second?.y ?? 0, 'charts stack').toBeGreaterThan((first?.y ?? 0) + 40);
            }
          }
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
    await showPasswordForm(page);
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
 * A 2560px screen: Contacts keeps its two panes, the profile card is not
 * stretched across a metre of screen, and nothing scrolls sideways.
 */
test('web at 2560: contacts stays two panes and the person card keeps a readable width', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 2560, height: 1440 } });
  const page = await context.newPage();
  try {
    await page.goto('/');
    await showPasswordForm(page);
    await page.getByLabel('Email').fill(AN);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(conversationList(page)).toBeVisible();
    const myId = JSON.parse(
      Buffer.from((await tokenOf(page)).split('.')[1] ?? '', 'base64url').toString('utf8'),
    ).sub as string;
    await page.goto(`/u/${myId}`);
    const card = page.getByRole('region', { name: /./ }).filter({ hasText: 'This is you.' });
    await expect(card).toBeVisible();
    const box = await card.boundingBox();
    expect(box?.width ?? 0, 'person card is not a metre wide').toBeLessThanOrEqual(768);
    await expect(page.getByRole('complementary', { name: 'Contacts' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectOneMain(page);
    await expectOneH1(page);
  } finally {
    await context.close();
  }
});
