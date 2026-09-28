import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { apiFor, groupWith, history, runId, signedInPage, tokenOf, AN, BINH } from '@e2e/support/fixtures';

/**
 * User symptom: "after clicking a reaction, at first nothing shows, only later does it appear".
 * Samples the chip every animation frame from the click for 5s, for each of the six buttons,
 * and logs first-visible, last-change, and the reaction request round trip.
 */

function bubble(page: Page, text: string) {
  return page.locator('div.max-w-xs', { hasText: text }).last();
}

async function sampleChips(page: Page, text: string, ms: number) {
  return page.evaluate(
    ({ text, ms }) =>
      new Promise<{ t: number; chips: string }[]>((resolve) => {
        const t0 = performance.now();
        const out: { t: number; chips: string }[] = [];
        let last = '<init>';
        const tick = () => {
          const b = Array.from(document.querySelectorAll('div.max-w-xs'))
            .filter((d) => d.textContent?.includes(text))
            .at(-1);
          const chips = b
            ? Array.from(b.querySelectorAll('span.rounded-full'))
                .map((s) => s.textContent?.trim())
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

    const sampling = sampleChips(an, text, 5000);
    tClick = Date.now();
    await bubble(an, text).locator(`button[aria-label="react ${code}"]`).click();
    const timeline = await sampling;
    const final = timeline.at(-1)?.chips ?? '';
    const server = (await history(anApi, conversationId)).find((m) => m.body === text);

    await an.reload();
    await expect(bubble(an, text)).toBeVisible({ timeout: 20000 });
    const afterReload = await bubble(an, text).locator('span.rounded-full').allInnerTexts();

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
