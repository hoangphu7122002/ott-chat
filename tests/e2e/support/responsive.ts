import { expect } from '@playwright/test';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';

/**
 * Shared pieces of the responsive suite (`responsive-web.spec.ts`,
 * `responsive-admin.spec.ts`).
 *
 * ### Why these six viewports
 *
 * Tablets are a first-class target, not a stretched phone, so the list is the
 * devices people actually hold:
 *
 * | name              | size      | what it is                                   |
 * | ----------------- | --------- | -------------------------------------------- |
 * | phone             | 390x844   | iPhone 14/15 — one pane + bottom tab bar     |
 * | tablet portrait   | 768x1024  | iPad mini / iPad — first width with 2 panes  |
 * | tablet portrait   | 820x1180  | iPad Air                                     |
 * | tablet landscape  | 1024x768  | iPad — where `lg:` starts                    |
 * | tablet landscape  | 1180x820  | iPad Air                                     |
 * | desktop           | 1440x900  | laptop, mouse                                |
 *
 * Everything narrower than {@link TOUCH_BELOW} is opened as a **touch device**
 * (`hasTouch` + `isMobile`), which is what makes `pointer: coarse` and
 * `hover: none` true. That matters: the 44px floor and the long-press path only
 * exist under those media features, so a test at 820px with a mouse would pass
 * on a layout that is broken for the iPad it is named after.
 */
export interface Viewport {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export const VIEWPORTS: readonly Viewport[] = [
  { name: 'phone 390', width: 390, height: 844 },
  { name: 'tablet portrait 768', width: 768, height: 1024 },
  { name: 'tablet portrait 820', width: 820, height: 1180 },
  { name: 'tablet landscape 1024', width: 1024, height: 768 },
  { name: 'tablet landscape 1180', width: 1180, height: 820 },
  { name: 'desktop 1440', width: 1440, height: 900 },
];

/** Widths below this are tested as touch devices; at and above it, a mouse. */
export const TOUCH_BELOW = 1400;

export const isTouch = (viewport: Viewport): boolean => viewport.width < TOUCH_BELOW;

/** The WCAG 2.5.5 / Apple HIG touch floor, in CSS pixels. */
export const TAP_PX = 44;

/**
 * Both colour schemes every responsive page is held to: layout, overflow and
 * 44px targets must hold in dark exactly as in light (the dark palette changes
 * colour, never size — but a rule that is only checked in one theme is a rule
 * that quietly stops holding in the other).
 */
export const SCHEMES = ['light', 'dark'] as const;
export type Scheme = (typeof SCHEMES)[number];

export async function contextFor(
  browser: Browser,
  viewport: Viewport,
  colorScheme: Scheme = 'light',
): Promise<BrowserContext> {
  const touch = isTouch(viewport);
  return browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    hasTouch: touch,
    isMobile: touch,
    colorScheme,
  });
}

/**
 * The page really is painted in `scheme`: the body's background is dark (or
 * light) by relative luminance. Without this, a scheme that failed to apply would
 * make the whole dark run a second light run that proves nothing.
 */
export async function expectScheme(page: Page, scheme: Scheme): Promise<void> {
  const luminance = await page.evaluate(() => {
    const [r = 0, g = 0, b = 0] = (
      getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) ?? []
    ).map(Number);
    const channel = (v: number) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  });
  if (scheme === 'dark') expect(luminance, 'body background should be dark').toBeLessThan(0.1);
  else expect(luminance, 'body background should be light').toBeGreaterThan(0.6);
}

/**
 * Wait for entrance animations to finish (a pane sliding in, a message rising):
 * a bounding box read mid-slide is 24px off screen and says nothing about layout.
 * Reduced motion would skip them; the suite runs with motion on, on purpose.
 */
export async function settleAnimations(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
  );
}

/**
 * No sideways page scroll. `scrollWidth` is the honest measure: an element that
 * is wider than the screen but clipped by an ancestor does not count, which is
 * right, because the user cannot reach it by scrolling the page either.
 */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    scrollWidth,
    `page scrolls sideways: scrollWidth ${scrollWidth} > ${clientWidth}`,
  ).toBeLessThanOrEqual(clientWidth);
}

/**
 * Exactly one `<main>` in the DOM (the shell used to be suspected of rendering
 * two). `display: none` still counts as in the DOM, which is the point: a hidden
 * second `<main>` is still a second landmark to some assistive tech.
 */
export async function expectOneMain(page: Page): Promise<void> {
  await expect(page.locator('main')).toHaveCount(1);
}

/**
 * Exactly one `<h1>` in the DOM, for the same reason as {@link expectOneMain}:
 * `display: none` still counts. The conversation list owns it on chat routes
 * (its pane stays in the DOM, hidden, beside an open thread) and the shell owns
 * it everywhere else, so a second one means a page grew its own title.
 */
export async function expectOneH1(page: Page): Promise<void> {
  await expect(page.locator('h1')).toHaveCount(1);
}

/**
 * Heading levels never jump down by more than one inside `<main>` (no h1 → h3):
 * a screen-reader user navigating by heading would be told a level is missing.
 */
export async function expectNoSkippedHeadings(page: Page): Promise<void> {
  const levels = await page.evaluate(() =>
    Array.from(document.querySelectorAll('main h1, main h2, main h3, main h4'))
      .filter((heading) => (heading as HTMLElement).offsetParent !== null)
      .map((heading) => Number(heading.tagName.slice(1))),
  );
  let previous = 0;
  for (const level of levels) {
    expect(level, `heading levels ${levels.join(',')} skip a level`).toBeLessThanOrEqual(previous + 1);
    previous = level;
  }
}

/** The nav rail's width (`--spacing-rail`, 4rem) — what a non-chat page loses off the viewport. */
export const RAIL_PX = 64;

/**
 * The width at which Contacts and Profile/Statistics switch layout, measured on
 * the PANE (a container query), not the viewport: 48rem of pane. Contacts gets the
 * pane's full width; Profile and Statistics sit inside a 16px gutter each side.
 */
export const TWO_PANE_PX = 768;
export const GUTTERS_PX = 32;

/**
 * The control is fully on screen: not clipped off any edge, not pushed below the
 * fold. For a composer this is "not hidden behind the keyboard's side of the
 * page" as far as a desktop browser can say; the keyboard itself is the manual
 * check in `docs`.
 */
export async function expectInViewport(page: Page, locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  await settleAnimations(page);
  const box = await locator.boundingBox();
  const size = page.viewportSize();
  expect(box, 'control has no box').not.toBeNull();
  if (box === null || size === null) return;
  const tolerance = 1;
  expect(box.x, 'clipped on the left').toBeGreaterThanOrEqual(-tolerance);
  expect(box.y, 'clipped at the top').toBeGreaterThanOrEqual(-tolerance);
  expect(box.x + box.width, 'clipped on the right').toBeLessThanOrEqual(size.width + tolerance);
  expect(box.y + box.height, 'below the fold').toBeLessThanOrEqual(size.height + tolerance);
}

/**
 * The control can be hit anywhere in a {@link TAP_PX} square around its centre.
 *
 * Not `boundingBox().height >= 44`: several controls draw small and widen their
 * hit area with an invisible overlay (a text link's `tap-area`, a reaction pill's
 * `::before`), and the layout box would call those too small. What a finger
 * needs is for the point 22px away to still land on the control, so that is what
 * is asked — `elementFromPoint` at the four edges of the square. It also fails
 * when a neighbour sits on top of part of the target.
 */
export async function expectTapTarget(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  await locator
    .page()
    .evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const misses = await locator.evaluate((element, half) => {
    const rect = element.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const probes: Array<[number, number]> = [
      [cx - (rect.width >= half * 2 ? rect.width / 2 - 2 : half - 2), cy],
      [cx + (rect.width >= half * 2 ? rect.width / 2 - 2 : half - 2), cy],
      [cx, cy - (rect.height >= half * 2 ? rect.height / 2 - 2 : half - 2)],
      [cx, cy + (rect.height >= half * 2 ? rect.height / 2 - 2 : half - 2)],
    ];
    return probes
      .filter(([x, y]) => x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight)
      .filter(([x, y]) => {
        const hit = document.elementFromPoint(x, y);
        return hit === null || !element.contains(hit);
      })
      .map(([x, y]) => `(${Math.round(x)},${Math.round(y)})`);
  }, TAP_PX / 2);
  expect(misses, `hit area is smaller than ${TAP_PX}px at ${misses.join(' ')}`).toEqual([]);
}

/**
 * A press-and-hold with a finger. Playwright's `touchscreen` can only tap, and a
 * long-press is the only way to reach per-message actions on a device with no
 * hover, so the touch events are sent through the DevTools protocol — the same
 * stream a real screen produces, which makes the browser raise `pointerdown`
 * with `pointerType: 'touch'`.
 */
export async function longPress(page: Page, locator: Locator, holdMs = 700): Promise<void> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('nothing to press: the target has no box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(holdMs);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
