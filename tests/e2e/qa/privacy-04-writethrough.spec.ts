import { test, expect } from '@playwright/test';
import { worldFor, signInUi, dumpStorage } from '@e2e/qa/privacy-support';
import { conversationNamed, screenText } from '@e2e/qa/ui-support';
import { messageIn } from '@e2e/support/fixtures';

/** Precondition probe for P1: is A's chat data written to A's database at all while signed in? */
test('P7 chat stores write through to the per-user db while signed in', async ({ browser, request }) => {
  const a = await worldFor(request, 'wt');
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await signInUi(page, a.email);
  await expect(conversationNamed(page, a.groupName)).toBeVisible();
  await conversationNamed(page, a.groupName).click();
  await expect(messageIn(page, a.messageText)).toBeVisible();
  for (const wait of [1000, 4000]) {
    await page.waitForTimeout(wait);
    const d = await dumpStorage(page);
    const c = d.contents[`ott-chat-cache:${a.id}`];
    console.log(
      `after +${wait}ms: dbs=${JSON.stringify(d.databases.map((x) => x.name))} conv=${JSON.stringify(c?.conversations?.keys)} msgs=${JSON.stringify(c?.messages?.keys)} meta=${JSON.stringify(c?.meta?.keys)} ls=${JSON.stringify(Object.keys(d.localStorage))}`,
    );
  }
  await page.reload();
  await page.waitForTimeout(3000);
  const d = await dumpStorage(page);
  const c = d.contents[`ott-chat-cache:${a.id}`];
  console.log(
    `after reload: conv=${JSON.stringify(c?.conversations?.keys)} msgs=${JSON.stringify(c?.messages?.keys)}`,
  );
  expect(JSON.stringify(c?.conversations?.values ?? [])).toContain(a.groupName);
  expect(JSON.stringify(c?.messages?.values ?? [])).toContain(a.messageText);
});

test('P7b cache survives a full load of a non-chat route', async ({ browser, request }) => {
  const a = await worldFor(request, 'wt2');
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await signInUi(page, a.email);
  await expect(conversationNamed(page, a.groupName)).toBeVisible();
  await page.waitForTimeout(1500);
  const conv = async (label: string) => {
    const d = await dumpStorage(page);
    const c = d.contents[`ott-chat-cache:${a.id}`];
    const has = JSON.stringify(c?.conversations?.values ?? []).includes(a.groupName);
    console.log(
      `${label}: url=${page.url()} conv keys=${JSON.stringify(c?.conversations?.keys)} hasGroup=${has}`,
    );
    return has;
  };
  const r0 = await conv('on / after sign-in');
  await page.goto('/profile');
  await page.waitForTimeout(2000);
  const r1 = await conv('after full load of /profile');
  await page.route('**/api/v1/conversations**', () => new Promise(() => undefined)); // hang list
  await page.goto('/');
  await page.waitForTimeout(2000);
  // `main` is the *thread* pane on a chat route — on `/` it says "Pick a
  // conversation to start reading". The conversation list is the shell's
  // `<aside>` beside it, so the screen this assertion means is the whole body
  // (T24's `screenText`, and the reasoning written out there).
  const screen = await screenText(page);
  console.log('/ with /conversations hung:', JSON.stringify(screen.slice(0, 300)));
  expect(r0).toBe(true);
  expect(r1, 'chat cache emptied by loading a non-chat route').toBe(true);
  expect(screen).toContain(a.groupName);
});
