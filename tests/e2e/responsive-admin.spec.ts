import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { AN, PASSWORD } from './support/fixtures';
import {
  SCHEMES,
  VIEWPORTS,
  contextFor,
  expectInViewport,
  expectNoHorizontalOverflow,
  expectOneMain,
  expectScheme,
  expectTapTarget,
  isTouch,
} from './support/responsive';

/**
 * The admin app (`clients/admin`, port 5174) at every width, touch where the
 * device is touch. It started as desktop-only — a header that wrapped onto three
 * lines on a phone, and tables that scrolled sideways with the Lock button
 * off-screen at 768 and 820px — so this pins the opposite: nothing scrolls
 * sideways, every section is one tap away, and a table is either fully drawn
 * (>=1024px) or stacked into cards.
 *
 * An (`an@example.com`) is the seeded admin. Whether the dashboard's figures
 * load depends on the analytics read-model being populated, which a bare local
 * stack is not; the layout assertions below hold either way, so they do not
 * depend on it.
 */

const ADMIN_URL = process.env.ADMIN_BASE_URL ?? 'http://localhost:5174';

const SECTIONS = [
  { nav: 'Dashboard', heading: 'System dashboard' },
  { nav: 'Users', heading: 'User activity' },
  { nav: 'Accounts', heading: 'Accounts' },
  { nav: 'Moderation', heading: 'Moderation log' },
  { nav: 'Admins', heading: 'Administrators' },
] as const;

const navButton = (page: Page, name: string) =>
  page.getByRole('navigation').getByRole('button', { name, exact: true });

for (const scheme of SCHEMES) {
  for (const viewport of VIEWPORTS) {
    const touch = isTouch(viewport);

    test(`admin at ${viewport.name} in ${scheme} mode: sign-in, every section, and the lock dialog fit`, async ({
      browser,
    }) => {
      const context = await contextFor(browser, viewport, scheme);
      const page = await context.newPage();
      try {
        await test.step('sign-in', async () => {
          await page.goto(ADMIN_URL);
          const email = page.getByLabel('Email');
          await expect(email).toBeVisible();
          await expectScheme(page, scheme);
          await expectInViewport(page, email);
          await expectInViewport(page, page.getByLabel('Password'));
          await expectInViewport(page, page.getByRole('button', { name: /sign in/i }));
          await expectNoHorizontalOverflow(page);
          await expectOneMain(page);
          if (touch) {
            await expectTapTarget(email);
            // The "Show password" toggle sits over the field's right edge (WCAG
            // 3.3.8 sign-in UX), so the edge probe would land on the toggle: the
            // field is asserted by its height and the toggle is its own target.
            const passwordBox = await page.getByLabel('Password').boundingBox();
            expect(passwordBox?.height ?? 0, 'password field is under 44px').toBeGreaterThanOrEqual(44);
            await expectTapTarget(page.getByRole('button', { name: /show password/i }));
            await expectTapTarget(page.getByRole('button', { name: /sign in/i }));
            await expectTapTarget(page.getByRole('button', { name: 'English', exact: true }));
          }
        });

        await page.getByLabel('Email').fill(AN);
        await page.getByLabel('Password').fill(PASSWORD);
        await page.getByRole('button', { name: /sign in/i }).click();
        await expect(page.getByRole('navigation')).toBeVisible();

        for (const { nav, heading } of SECTIONS) {
          await test.step(nav, async () => {
            await navButton(page, nav).click();
            await expect(page.getByRole('heading', { name: heading })).toBeVisible();
            await expectNoHorizontalOverflow(page);
            await expectOneMain(page);

            // The whole nav and Sign out are on screen at once — no wrapping
            // that pushes one off an edge, no controls on a line of their own.
            for (const section of SECTIONS) await expectInViewport(page, navButton(page, section.nav));
            const signOut = page.getByRole('button', { name: 'Sign out' });
            await expectInViewport(page, signOut);
            if (touch) {
              for (const section of SECTIONS) await expectTapTarget(navButton(page, section.nav));
              await expectTapTarget(signOut);
            }
          });
        }

        await test.step('accounts: a table at >=1024px, cards below, and the dialog fits', async () => {
          await navButton(page, 'Accounts').click();
          const lock = page.getByRole('button', { name: 'Lock', exact: true }).first();
          // Accounts exist on any seeded stack; if this one has none to lock there
          // is no table to judge.
          await expect(lock).toBeVisible({ timeout: 15000 });

          const table = page.getByRole('table');
          await expect(table).toBeVisible();
          // The table is fully drawn or stacked: never a scroll box with a column
          // (the Lock button, once) hidden past its edge.
          const scrolls = await table.evaluate((element) => {
            const box = element.parentElement;
            return box === null ? false : box.scrollWidth > box.clientWidth + 1;
          });
          expect(scrolls, 'the accounts table scrolls sideways inside its card').toBe(false);
          await expectInViewport(page, lock);
          if (touch) await expectTapTarget(lock);

          await lock.click();
          const dialog = page.getByRole('dialog');
          await expect(dialog).toBeVisible();
          await expectInViewport(page, dialog);
          await expectInViewport(page, dialog.getByRole('button', { name: 'Cancel' }));
          if (touch) {
            await expectTapTarget(dialog.getByRole('button', { name: 'Cancel' }));
            await expectTapTarget(dialog.getByRole('textbox'));
          }
          await expectNoHorizontalOverflow(page);
          await dialog.getByRole('button', { name: 'Cancel' }).click();
          await expect(dialog).toHaveCount(0);
        });
      } finally {
        await context.close();
      }
    });
  }
}
