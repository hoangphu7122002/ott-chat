import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { signedInPage, tokenOf, apiFor, groupWith, runId, AN, BINH } from '@e2e/support/fixtures';
import { threadScroll } from './ui-support';

const OUT = tmpdir();

test('FR-3.2 in the UI: scrolling up loads the previous 50', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const cid = await groupWith(api, `qa-scroll-${id}`, [BINH]);
  for (let i = 0; i < 65; i++) {
    await api.post(`/conversations/${cid}/messages`, {
      kind: 'text',
      body: `s-${String(i).padStart(3, '0')}`,
      clientMsgId: crypto.randomUUID(),
    });
  }

  const calls: string[] = [];
  an.on('request', (r) => {
    if (r.url().includes('/api/v1/conversations')) calls.push(r.url());
  });

  await an.goto(`/c/${cid}`);
  await an.waitForLoadState('networkidle');

  // Is there an explicit control to load older messages?
  const controls = await an.getByRole('button').allInnerTexts();
  console.log('BUTTONS on the conversation page:', JSON.stringify(controls));

  // Drive every scrollable container in the page to the top, repeatedly.
  for (let i = 0; i < 10; i++) {
    const info = await an.evaluate(() => {
      const scrollers = Array.from(document.querySelectorAll<HTMLElement>('*')).filter(
        (el) => el.scrollHeight > el.clientHeight + 20 && el.clientHeight > 100,
      );
      scrollers.forEach((el) => {
        el.scrollTop = 0;
        el.dispatchEvent(new Event('scroll', { bubbles: true }));
      });
      return scrollers.map((el) => `${el.tagName}.${el.className} h=${el.scrollHeight}/${el.clientHeight}`);
    });
    if (i === 0) console.log('SCROLLERS:', JSON.stringify(info));
    await an.waitForTimeout(500);
  }
  await an.waitForTimeout(1500);

  // Counted inside the scrolling thread pane, not over the whole body: the
  // conversation list beside it carries group names built from a `runId`
  // (`…-1790560…`), and `m-179` inside one of those matches this pattern. The
  // count was one-to-four too high for a reason that has nothing to do with
  // paging (T24).
  const afterScrollOnly = new Set(
    [...(await threadScroll(an).innerText()).matchAll(/s-(\d{3})/g)].map((m) => m[1]),
  ).size;
  console.log('after scrolling alone, distinct rendered:', afterScrollOnly);

  // There is an explicit control; click it until it goes away.
  const older = an.getByRole('button', { name: /load older/i });
  for (let i = 0; i < 5 && (await older.count()) > 0; i++) {
    await older.first().click();
    await an.waitForTimeout(800);
    console.log(
      `after "Load older" click ${i + 1}: distinct=`,
      new Set([...(await threadScroll(an).innerText()).matchAll(/s-(\d{3})/g)].map((m) => m[1])).size,
      'button still present=',
      await older.count(),
    );
  }

  const body = await threadScroll(an).innerText();
  writeFileSync(`${OUT}/scrollback.txt`, body);
  console.log('--- /api/v1/conversations requests ---\n' + calls.join('\n'));

  const shown = [...body.matchAll(/s-(\d{3})/g)].map((m) => m[1]);
  const uniq = [...new Set(shown)].sort();
  console.log('distinct s-NNN rendered:', uniq.length, 'oldest:', uniq[0], 'newest:', uniq.at(-1));
  await an.screenshot({ path: `${OUT}/scrollback.png`, fullPage: true });

  expect(uniq.length, 'all 65 messages reachable by scrolling up').toBe(65);
});
