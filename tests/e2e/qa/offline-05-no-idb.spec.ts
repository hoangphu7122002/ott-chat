import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import {
  AN,
  BINH,
  apiFor,
  groupWith,
  messageIn,
  runId,
  signIn,
  signedInPage,
  tokenOf,
} from '@e2e/support/fixtures';
import { conversationNamed } from '@e2e/qa/ui-support';
import { send } from '@e2e/qa/offline-support';

/**
 * Plan §2 item 5 / D-119: "Private window or IndexedDB refused → the app works
 * exactly as before (loading states, no errors)."
 */
const breakers = {
  'baseline (IndexedDB works)': () => undefined,
  'indexedDB deleted': () => {
    Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true });
  },
  'indexedDB.open throws': () => {
    const f = window.indexedDB;
    f.open = () => {
      throw new DOMException('refused by test', 'SecurityError');
    };
  },
  'indexedDB.open errors async': () => {
    const f = window.indexedDB;
    f.open = () => {
      const req = {} as IDBOpenDBRequest & { onerror: ((e: Event) => void) | null };
      Object.defineProperty(req, 'error', {
        value: new DOMException('refused by test', 'InvalidStateError'),
      });
      setTimeout(() => {
        const ev = new Event('error');
        req.onerror?.(ev);
        (req as unknown as { dispatchEvent?: (e: Event) => void }).dispatchEvent?.(ev);
      }, 10);
      return Object.assign(new EventTarget(), req) as unknown as IDBOpenDBRequest;
    };
  },
  'indexedDB.open never answers': () => {
    const f = window.indexedDB;
    f.open = () => Object.assign(new EventTarget(), {}) as unknown as IDBOpenDBRequest;
  },
} as const;

async function brokenPage(browser: Browser, breaker: () => void, errors: string[]): Promise<Page> {
  const ctx = await browser.newContext();
  await ctx.addInitScript(breaker);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(`[http ${r.status()}] ${r.request().method()} ${r.url()}`);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`[console.error] ${m.text().slice(0, 300)}`);
  });
  return page;
}

for (const [label, breaker] of Object.entries(breakers)) {
  test(`item 5 (${label}): the app works as before`, async ({ browser, request }) => {
    const id = runId();
    const an = await signedInPage(browser, AN);
    const anApi = apiFor(request, await tokenOf(an));
    const name = `qa-off5-${id}`;
    const conv = await groupWith(anApi, name, [BINH]);
    await send(anApi, conv, `off5-${id}-hello`);

    const errors: string[] = [];
    const b = await brokenPage(browser, breaker, errors);
    const t0 = Date.now();
    await signIn(b, BINH);
    const signInMs = Date.now() - t0;
    await expect(conversationNamed(b, name)).toBeVisible({ timeout: 10_000 });
    await conversationNamed(b, name).click();
    await expect(messageIn(b, `off5-${id}-hello`)).toBeVisible();

    // Send through the UI.
    const mine = `off5-${id}-reply`;
    await b.getByPlaceholder('Message').fill(mine);
    await b.keyboard.press('Enter');
    await expect(messageIn(b, mine)).toBeVisible();
    await expect
      .poll(
        async () =>
          (await anApi.get(`/conversations/${conv}/messages?limit=50`)) as { items: { body: string }[] },
      )
      .toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ body: mine })]) });

    // Reload: as before, a loading state first, then the list from the network.
    let sawLoading = false;
    await b.goto('/');
    sawLoading = await b
      .getByText('Loading conversations…')
      .waitFor({ timeout: 3000 })
      .then(
        () => true,
        () => false,
      );
    await expect(conversationNamed(b, name)).toBeVisible({ timeout: 10_000 });
    await b.goto(`/c/${conv}`);
    await expect(messageIn(b, mine)).toBeVisible({ timeout: 10_000 });

    console.log(
      `[item5 ${label}] signIn ${signInMs}ms; loading state on reload: ${sawLoading}; errors: ${JSON.stringify(errors)}`,
    );
    expect(
      errors.filter((e) => e.startsWith('[pageerror]')),
      'no uncaught errors',
    ).toEqual([]);
    // "Failed to load resource" is Chromium logging an HTTP status (printed above as [http …]); the
    // baseline with a working IndexedDB logs the same ones, so they are not what item 5 is about.
    expect(
      errors.filter((e) => !e.includes('Failed to load resource')),
      'no console errors',
    ).toEqual([]);
  });
}
