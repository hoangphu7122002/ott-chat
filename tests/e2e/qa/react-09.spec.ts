import { expect, test } from '@playwright/test';
import {
  apiFor,
  groupWith,
  history,
  runId,
  signedInPage,
  tokenOf,
  AN,
  BINH,
  messageIn,
  thread,
} from '@e2e/support/fixtures';
import { bubble } from './ui-support';

/*
 * `messageIn(page, body)` rather than `page.getByText(body)`: since T1 the
 * conversation list stays beside the thread and previews the last message, so
 * a bare getByText matches the preview AND the bubble and fails strict mode —
 * a failure that reads like a missing message and is not one (T11's reason 3;
 * repaired across the qa suite by T24). It scopes to the thread landmark.
 */

/**
 * FR-5.6 through the UI: sender retracts from the bubble; reader sees marker,
 * body gone; soft delete.
 *
 * ### What the redesign changed (T24)
 *
 * The bubble anchor moved into `./ui-support` — `div.max-w-xs` is gone.
 *
 * The behaviour change is *Retract*'s place. main had it as a seventh control
 * sitting on every bubble; T23 put it inside the same popover as the reaction
 * picker, because six always-on affordances on a message nobody has touched is
 * the brief's loudest complaint. So "does this message offer a retract" is now
 * a question about the popover, not about the bubble's resting state, and the
 * "not on someone else's message" check has to open the popover to be worth
 * anything — a `count() === 0` against a closed popover would pass even if the
 * control were there.
 */

test('FR-5.6 · sender retracts from the UI; both sides see the marker, body gone', async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-rui-${id}`, [BINH]);
  const mine = `mine-${id}`;
  await anApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: mine,
    clientMsgId: crypto.randomUUID(),
  });

  const binh = await signedInPage(browser, BINH);
  const binhApi = apiFor(request, await tokenOf(binh));
  const theirs = `theirs-${id}`;
  await binhApi.post(`/conversations/${conversationId}/messages`, {
    kind: 'text',
    body: theirs,
    clientMsgId: crypto.randomUUID(),
  });

  await an.goto(`/c/${conversationId}`);
  await binh.goto(`/c/${conversationId}`);
  await expect(bubble(an, theirs)).toBeVisible({ timeout: 20000 });
  await expect(bubble(binh, mine)).toBeVisible({ timeout: 20000 });

  // Only own messages carry the control — checked with the popover OPEN, or
  // the assertion proves nothing (see the note at the top).
  await bubble(an, theirs).getByRole('button', { name: 'Add reaction' }).click();
  expect(
    await bubble(an, theirs)
      .getByRole('button', { name: /retract/i })
      .count(),
    'no retract on others',
  ).toBe(0);
  await an.keyboard.press('Escape');

  await bubble(an, mine).getByRole('button', { name: 'Add reaction' }).click();
  const ctl = bubble(an, mine).getByRole('button', { name: /retract/i });
  await expect(ctl).toHaveCount(1);

  an.on('dialog', (d) => void d.accept());
  const t0 = Date.now();
  await ctl.click();
  // Scoped to the thread: "Message retracted" is also what the list pane
  // previews for that conversation, and the pane holds a row per group this
  // suite has made — two rows, one strict-mode failure (T24).
  await expect(thread(an).getByText(/retracted/i)).toBeVisible({ timeout: 10000 });
  const senderMs = Date.now() - t0;
  await expect(messageIn(an, mine)).toHaveCount(0);

  let readerLive = -1;
  try {
    await expect(thread(binh).getByText(/retracted/i)).toBeVisible({ timeout: 60000 });
    readerLive = Date.now() - t0;
  } catch {
    readerLive = -1;
  }
  const readerBodyLive = await messageIn(binh, mine).count();

  await binh.reload();
  await expect(bubble(binh, theirs)).toBeVisible({ timeout: 20000 });
  // The first bubble on screen after a reload is no longer proof that the
  // history page has answered (D-119, release #10): the local cache paints the
  // thread it already had, and the retraction — which this reader never
  // received live — arrives with the page a moment later. Counting here, as
  // this did, counted the cached frame and read 0 for both.
  //
  // Two halves, from both branches. The *assertion* is main's: poll for the
  // converged state — body gone AND marker shown — rather than for either one
  // alone, since the cached frame satisfies "marker absent" and the corrected
  // frame satisfies it too, a moment apart. The *locators* are this branch's:
  // `binh.getByText(mine)` unscoped now matches the conversation list preview
  // as well as the bubble, so an unscoped count can never reach 0 while the
  // row is on screen. `thread()` and `messageIn()` scope to the thread pane.
  //
  // 20s, not 5s: `ClientStorageProvider` spends up to 1s rendering nothing
  // before the cache arrives, and this suite runs several workers deep.
  await expect
    .poll(
      async () =>
        (await messageIn(binh, mine).count()) === 0 &&
        (await thread(binh)
          .getByText(/retracted/i)
          .count()) === 1,
      { timeout: 20000 },
    )
    .toBe(true);
  const markerAfterReload = await thread(binh)
    .getByText(/retracted/i)
    .count();
  const bodyAfterReload = await messageIn(binh, mine).count();
  await an.reload();
  await expect(bubble(an, theirs)).toBeVisible({ timeout: 20000 });
  await expect(thread(an).getByText(/retracted/i)).toHaveCount(1, { timeout: 20000 });
  const senderMarkerReload = await thread(an)
    .getByText(/retracted/i)
    .count();

  const row = (await history(binhApi, conversationId)).find((m) => m.retractedAt !== undefined);

  console.log(
    `[R-3] senderMs=${senderMs} readerLive=${readerLive} readerBodyLive=${readerBodyLive} markerAfterReload=${markerAfterReload} bodyAfterReload=${bodyAfterReload} senderMarkerReload=${senderMarkerReload} row=${JSON.stringify(row)}`,
  );
  expect(markerAfterReload).toBe(1);
  expect(bodyAfterReload).toBe(0);
  expect(senderMarkerReload).toBe(1);
  expect(row, 'soft delete: row still listed with retractedAt').toBeDefined();
  expect(row?.body).toBe('');
  // Other message untouched.
  await expect(bubble(an, theirs)).toBeVisible();
  await an.context().close();
  await binh.context().close();
});
