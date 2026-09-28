import { expect, test, type Page } from '@playwright/test';
import { apiFor, groupWith, history, runId, signedInPage, tokenOf, AN, BINH } from '@e2e/support/fixtures';
import { chipsOf, openConversation, react, sendViaUi } from './ui-support';

/**
 * ### Q-9 direct probe — a tap during an in-flight reaction is not dropped
 *
 * react-01:148 reaches Q-9 only when load makes the first PUT slow. This makes
 * it deterministic: every reaction PUT is held 1500ms, so the later taps land
 * while the first is in flight. Per Q-9's Decision the chip follows the
 * latest tap at once, and the last tap wins on the server.
 */
const HOLD_MS = 1500;

async function holdReactionPuts(page: Page, wire: string[]): Promise<void> {
  await page.route(/\/reactions$/, async (route) => {
    const req = route.request();
    wire.push(`${req.method()} ${req.postData() ?? ''}`);
    await new Promise((r) => setTimeout(r, HOLD_MS));
    await route.continue();
  });
}

async function setup(
  browser: Parameters<typeof signedInPage>[0],
  request: Parameters<typeof apiFor>[0],
  tag: string,
) {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-q9-${tag}-${id}`, [BINH]);
  const text = `q9-${tag}-${id}`;
  await openConversation(an, conversationId);
  await sendViaUi(an, text);
  return { an, anApi, conversationId, text };
}

const serverReactions = async (api: ReturnType<typeof apiFor>, conversationId: string, text: string) =>
  (await history(api, conversationId)).find((m) => m.body === text)?.reactions ?? [];

test('Q-9 probe: heart then haha while the first PUT is in flight — haha wins', async ({
  browser,
  request,
}) => {
  const { an, anApi, conversationId, text } = await setup(browser, request, 'two');
  const wire: string[] = [];
  await holdReactionPuts(an, wire);
  const chips = chipsOf(an, text);
  await react(an, text, 'heart');
  await react(an, text, 'haha');
  // the latest tap shows at once, before the first PUT has settled
  await expect(chips).toHaveAccessibleName(/^haha 1/, { timeout: HOLD_MS - 300 });
  await expect
    .poll(() => serverReactions(anApi, conversationId, text), { timeout: 10000 })
    .toEqual([{ code: 'haha', count: 1, mine: true }]);
  await an.waitForTimeout(1000);
  console.log(`[Q-9 two] wire=${JSON.stringify(wire)} chips=${JSON.stringify(await chips.allInnerTexts())}`);
  await expect(chips).toHaveCount(1);
  await expect(chips).toHaveAccessibleName(/^haha 1/);
  await an.context().close();
});

test('Q-9 probe: heart, haha, heart in quick succession — heart wins, one chip', async ({
  browser,
  request,
}) => {
  const { an, anApi, conversationId, text } = await setup(browser, request, 'three');
  const wire: string[] = [];
  await holdReactionPuts(an, wire);
  const chips = chipsOf(an, text);
  await react(an, text, 'heart');
  await react(an, text, 'haha');
  await react(an, text, 'heart');
  await expect(chips).toHaveAccessibleName(/^heart 1/, { timeout: HOLD_MS - 300 });
  await an.waitForTimeout(HOLD_MS * 3 + 1000);
  const server = await serverReactions(anApi, conversationId, text);
  console.log(
    `[Q-9 three] wire=${JSON.stringify(wire)} server=${JSON.stringify(server)} chips=${JSON.stringify(await chips.allInnerTexts())}`,
  );
  expect(server).toEqual([{ code: 'heart', count: 1, mine: true }]);
  await expect(chips).toHaveCount(1);
  await expect(chips).toHaveAccessibleName(/^heart 1/);
  expect(
    wire.length,
    'one request in flight at a time: at most 2 PUTs for 3 coalesced taps',
  ).toBeLessThanOrEqual(2);
  await an.context().close();
});
