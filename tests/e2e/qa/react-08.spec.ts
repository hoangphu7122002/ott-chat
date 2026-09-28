import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { apiFor, groupWith, history, runId, signedInPage, tokenOf, AN, BINH } from '@e2e/support/fixtures';
import { bubble, chipsOf } from './ui-support';

/**
 * User symptom: "after clicking a reaction, at first nothing shows, only later does it appear".
 * Samples the chip every animation frame from the click for 5s, for each of the six buttons,
 * and logs first-visible, last-change, and the reaction request round trip.
 *
 * ### What the redesign changed here (T24)
 *
 * Two things, and only one of them is a selector. The bubble is no longer
 * `div.max-w-xs` and a reaction chip is no longer `span.rounded-full` — that
 * part is a rename, and `./ui-support` holds the new anchors.
 *
 * The other is real: the six emoji used to be an always-on row under every
 * bubble, so "click" was one event. They are now behind an **Add reaction**
 * trigger, so a tap is open-then-choose. The latency this test exists to
 * measure is the one between *choosing* an emoji and the chip appearing, so
 * the picker is opened first and sampling starts after that — timing the
 * popover's own open animation would make the number mean something else.
 */

/**
 * The same rAF sampler, anchored the way `./ui-support` is: the bubble is the
 * parent of the `<p>` carrying the body, and a chip is a `<button>` whose
 * accessible name is `"<code> <count>"`. Read inside the page, so it has to be
 * expressed as DOM rather than as a locator.
 */
async function sampleChips(page: Page, text: string, ms: number) {
  return page.evaluate(
    ({ text, ms }) =>
      new Promise<{ t: number; chips: string }[]>((resolve) => {
        const t0 = performance.now();
        const out: { t: number; chips: string }[] = [];
        let last = '<init>';
        const tick = () => {
          const body = Array.from(document.querySelectorAll('p')).filter((p) =>
            p.textContent?.includes(text),
          );
          const b = body.at(-1)?.parentElement ?? null;
          const chips = b
            ? Array.from(b.querySelectorAll('button[aria-label]'))
                .filter((el) =>
                  /^(like|heart|haha|wow|sad|angry) \d+/.test(el.getAttribute('aria-label') ?? ''),
                )
                .map((el) => el.textContent?.trim())
                .join('|')
            : '<no bubble>';
          if (chips !== last) {
            out.push({ t: Math.round(performance.now() - t0), chips });
            last = chips;
          }
          if (performance.now() - t0 < ms) requestAnimationFrame(tick);
          else resolve(out);
        };
        tick();
      }),
    { text, ms },
  );
}

for (const code of ['like', 'heart', 'haha', 'wow', 'sad', 'angry']) {
  test(`FR-5.5 · latency click→visible→persisted · ${code}`, async ({ browser, request }) => {
    test.setTimeout(60000);
    const id = runId();
    const an = await signedInPage(browser, AN);
    const anApi = apiFor(request, await tokenOf(an));
    const conversationId = await groupWith(anApi, `qa-lat-${code}-${id}`, [BINH]);
    const text = `lat-${code}-${id}`;
    await anApi.post(`/conversations/${conversationId}/messages`, {
      kind: 'text',
      body: text,
      clientMsgId: crypto.randomUUID(),
    });
    await an.goto(`/c/${conversationId}`);
    await expect(bubble(an, text)).toBeVisible({ timeout: 20000 });

    const wire: string[] = [];
    let tClick = 0;
    an.on('requestfinished', async (req) => {
      if (!/\/reactions$/.test(new URL(req.url()).pathname)) return;
      const res = await req.response();
      wire.push(
        `+${Date.now() - tClick}ms ${req.method()} ${req.postData() ?? ''} -> ${res?.status()} ${(await res?.text().catch(() => '')) ?? ''}`,
      );
    });

    // Open the picker first — see the note at the top of the file.
    await bubble(an, text).getByRole('button', { name: 'Add reaction' }).click();
    const sampling = sampleChips(an, text, 5000);
    tClick = Date.now();
    await bubble(an, text)
      .getByRole('button', { name: `react ${code}`, exact: true })
      .click();
    const timeline = await sampling;
    const final = timeline.at(-1)?.chips ?? '';
    const server = (await history(anApi, conversationId)).find((m) => m.body === text);

    await an.reload();
    await expect(bubble(an, text)).toBeVisible({ timeout: 20000 });
    const afterReload = await chipsOf(an, text).allInnerTexts();

    console.log(
      `[LAT ${code}] timeline=${JSON.stringify(timeline)} wire=${JSON.stringify(wire)} server=${JSON.stringify(server?.reactions)} afterReload=${JSON.stringify(afterReload)}`,
    );

    const firstVisible = timeline.find(
      (s) => s.chips.length > 0 && s.chips !== '<no bubble>' && s.chips !== '<init>',
    );
    expect(firstVisible, 'a chip must appear').toBeDefined();
    expect(firstVisible!.t, 'chip visible within 300ms of click').toBeLessThan(300);
    expect(final, 'chip still there 5s later').not.toBe('');
    expect(
      timeline.filter((s) => s.chips === '').length,
      'chip never disappears after first showing',
    ).toBeLessThanOrEqual(1);
    expect(server?.reactions?.length).toBe(1);
    expect(afterReload.length).toBe(1);
    await an.context().close();
  });
}
