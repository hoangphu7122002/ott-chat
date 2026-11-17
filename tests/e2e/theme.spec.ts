import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { AN, PASSWORD, conversationRows, signIn } from './support/fixtures';
import { expectScheme } from './support/responsive';

/**
 * Theme and density, as a person meets them: a 3-state choice (system / light /
 * dark) that applies at once, is remembered, never flashes the wrong theme on
 * reload, and — under `prefers-reduced-motion` — takes every animation away.
 * Contrast is NOT asserted here: it is computed from the token file by
 * `clients/theme/tests/theme.test.ts`, which cannot be fooled by what a browser
 * happens to have painted.
 *
 * Needs the local stack up with mocks off, like every spec in this directory.
 */

const ADMIN_URL = process.env.ADMIN_BASE_URL ?? 'http://localhost:5174';

const root = (page: Page) => page.locator('html');

test.describe('web', () => {
  test('Profile: the theme choice applies, persists across a reload, and "System" follows the OS', async ({
    browser,
  }) => {
    const context = await browser.newContext({ colorScheme: 'light' });
    const page = await context.newPage();
    try {
      await signIn(page, AN);
      await page.goto('/profile');
      const theme = page.getByRole('group', { name: 'Theme' });

      // Default: "System" — no attribute, so the OS decides.
      await expect(theme.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
      await expect(root(page)).not.toHaveAttribute('data-theme', /.*/);
      await expectScheme(page, 'light');

      await theme.getByRole('button', { name: 'Dark' }).click();
      await expect(root(page)).toHaveAttribute('data-theme', 'dark');
      await expectScheme(page, 'dark');

      // A reload paints dark from the first frame: the attribute is set by the
      // inline script in <head>, before any module loads.
      await page.reload({ waitUntil: 'domcontentloaded' });
      expect(await root(page).getAttribute('data-theme')).toBe('dark');
      await expectScheme(page, 'dark');

      // An explicit choice beats the OS...
      await theme.getByRole('button', { name: 'Light' }).click();
      await page.emulateMedia({ colorScheme: 'dark' });
      await expectScheme(page, 'light');

      // ...and "System" hands the decision back to it, live.
      await theme.getByRole('button', { name: 'System' }).click();
      await expect(root(page)).not.toHaveAttribute('data-theme', /.*/);
      await expectScheme(page, 'dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await expectScheme(page, 'light');
    } finally {
      await context.close();
    }
  });

  test('Profile: Compact density shortens the conversation rows and is remembered', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    try {
      await signIn(page, AN);
      const row = conversationRows(page).first();
      await expect(row).toBeVisible();
      expect((await row.boundingBox())?.height).toBeCloseTo(72, 0);

      await page.goto('/profile');
      const density = page.getByRole('group', { name: 'Density' });
      await density.getByRole('button', { name: 'Compact' }).click();
      await expect(root(page)).toHaveAttribute('data-density', 'compact');

      await page.goto('/');
      await expect(conversationRows(page).first()).toBeVisible();
      expect((await conversationRows(page).first().boundingBox())?.height).toBeCloseTo(64, 0);

      await page.reload({ waitUntil: 'domcontentloaded' });
      expect(await root(page).getAttribute('data-density')).toBe('compact');
    } finally {
      await context.close();
    }
  });

  test('prefers-reduced-motion: every motion token is zero and nothing animates', async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await context.newPage();
    try {
      await signIn(page, AN);
      const measured = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        const probe = document.createElement('div');
        probe.className = 'animate-msg-in transition-colors';
        document.body.append(probe);
        const probeStyle = getComputedStyle(probe);
        const result = {
          send: style.getPropertyValue('--duration-send').trim(),
          pop: style.getPropertyValue('--duration-pop').trim(),
          paneIn: style.getPropertyValue('--duration-pane-in').trim(),
          paneOut: style.getPropertyValue('--duration-pane-out').trim(),
          animation: Number.parseFloat(probeStyle.animationDuration),
          transition: Number.parseFloat(probeStyle.transitionDuration),
        };
        probe.remove();
        return result;
      });
      expect(measured).toMatchObject({ send: '0ms', pop: '0ms', paneIn: '0ms', paneOut: '0ms' });
      expect(measured.animation).toBeLessThan(0.001);
      expect(measured.transition).toBeLessThan(0.001);
    } finally {
      await context.close();
    }
  });

  test('without reduced motion the send animation is 180ms', async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: 'no-preference' });
    const page = await context.newPage();
    try {
      await signIn(page, AN);
      const seconds = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.className = 'animate-msg-in';
        document.body.append(probe);
        const value = Number.parseFloat(getComputedStyle(probe).animationDuration);
        probe.remove();
        return value;
      });
      expect(seconds).toBeCloseTo(0.18, 2);
    } finally {
      await context.close();
    }
  });
});

test.describe('admin', () => {
  test('the header toggle steps System, Light, Dark and the choice survives a reload', async ({
    browser,
  }) => {
    const context = await browser.newContext({ colorScheme: 'light' });
    const page = await context.newPage();
    try {
      await page.goto(ADMIN_URL);
      await page.getByLabel('Email').fill(AN);
      await page.getByLabel('Password').fill(PASSWORD);
      await page.getByRole('button', { name: /sign in/i }).click();

      const toggle = page.getByRole('button', { name: /^Theme: / });
      await expect(toggle).toHaveAccessibleName('Theme: System');
      await expectScheme(page, 'light');

      await toggle.click();
      await expect(toggle).toHaveAccessibleName('Theme: Light');
      await expect(root(page)).toHaveAttribute('data-theme', 'light');

      await toggle.click();
      await expect(toggle).toHaveAccessibleName('Theme: Dark');
      await expect(root(page)).toHaveAttribute('data-theme', 'dark');
      await expectScheme(page, 'dark');

      await page.reload({ waitUntil: 'domcontentloaded' });
      expect(await root(page).getAttribute('data-theme')).toBe('dark');
      await expectScheme(page, 'dark');
    } finally {
      await context.close();
    }
  });
});
