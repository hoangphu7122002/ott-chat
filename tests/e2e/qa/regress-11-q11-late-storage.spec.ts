import { test, expect, type Page } from '@playwright/test';
import { register, signInAs, apiFor, direct, runId } from './sweep-support';

/**
 * ### Q-11 direct probe — a late IndexedDB must not remount the tree (D-119)
 *
 * sweep-01:117 only reaches Q-11 by load. This makes the cause deterministic:
 * every `indexedDB.open` success is held back 4s, well past the 1s open
 * deadline, so the app first renders with no storage and then gets the real
 * one. Text typed in between (an unsaved display name, a composer draft) must
 * survive, and the very same DOM element must still be connected: a remount
 * would replace it.
 */
const HOLD_MS = 4000;

async function holdIndexedDbOpen(page: Page): Promise<void> {
  await page.context().addInitScript((hold: number) => {
    const w = window as unknown as { __idbHeld: number; __idbReleased: number };
    w.__idbHeld = 0;
    w.__idbReleased = 0;
    const realOpen = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (this: IDBFactory, ...args: [string, number?]) {
      const req = realOpen.apply(this, args);
      let replay = false;
      req.addEventListener('success', (e) => {
        if (replay) return;
        e.stopImmediatePropagation();
        w.__idbHeld += 1;
        setTimeout(() => {
          replay = true;
          w.__idbReleased += 1;
          req.dispatchEvent(new Event('success'));
        }, hold);
      });
      return req;
    };
  }, HOLD_MS);
}

async function heldState(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __idbHeld: number; __idbReleased: number };
    return { held: w.__idbHeld, released: w.__idbReleased };
  });
}

async function markAndType(page: Page, selector: ReturnType<Page['getByLabel']>, text: string) {
  await selector.fill(text);
  await selector.evaluate((el) => {
    (window as unknown as { __probe: Element }).__probe = el;
  });
}

async function expectSurvived(
  page: Page,
  selector: ReturnType<Page['getByLabel']>,
  text: string,
  tag: string,
) {
  const before = await heldState(page);
  console.log(`[Q-11 ${tag}] typed while held=${before.held} released=${before.released}`);
  expect(before.held, 'an IndexedDB open was held back').toBeGreaterThan(0);
  expect(before.released, 'typed before the storage arrived').toBe(0);
  await expect
    .poll(async () => (await heldState(page)).released, { timeout: HOLD_MS + 5000 })
    .toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  const connected = await page.evaluate(
    () => (window as unknown as { __probe: Element }).__probe.isConnected,
  );
  const value = await selector.inputValue();
  console.log(`[Q-11 ${tag}] after storage arrived: connected=${connected} value=${JSON.stringify(value)}`);
  expect(connected, 'the typed-into element must not be replaced by a remount').toBe(true);
  expect(value).toBe(text);
}

test('Q-11 probe: an unsaved display name survives a late storage', async ({ browser, request }) => {
  const u = await register(request, 'q11p');
  const page = await signInAs(browser, u.email, []);
  await holdIndexedDbOpen(page);
  await page.goto('/profile');
  const field = page.getByLabel(/display name/i);
  await expect(field).toBeVisible({ timeout: 10000 });
  const text = `typed-${runId()}`;
  await markAndType(page, field, text);
  await expectSurvived(page, field, text, 'profile');
  await page.context().close();
});

test('Q-11 probe: a composer draft survives a late storage', async ({ browser, request }) => {
  const u = await register(request, 'q11c');
  const peer = await register(request, 'q11cp');
  const conversationId = await direct(apiFor(request, u.token), peer.id);
  const page = await signInAs(browser, u.email, []);
  await holdIndexedDbOpen(page);
  await page.goto(`/c/${conversationId}`);
  const composer = page.getByPlaceholder('Message');
  await expect(composer).toBeVisible({ timeout: 10000 });
  const text = `draft-${runId()}`;
  await markAndType(page, composer, text);
  await expectSurvived(page, composer, text, 'composer');
  await page.context().close();
});
