import { expect, test } from '@playwright/test';
import { AN, apiFor, findUser, runId, signIn, thread, tokenOf } from '@e2e/support/fixtures';
import { mediaTab, openInfo, sendImage, tiles } from './r11-browse-support';

test.setTimeout(120_000);

test('a retracted image leaves the gallery', async ({ page, request }) => {
  const id = runId();
  await signIn(page, AN);
  const api = apiFor(request, await tokenOf(page));
  const binh = await findUser(api, 'binh');
  const conv = (
    (await api.post('/conversations', { kind: 'group', name: `rb09 ${id}`, memberIds: [binh.id] })) as {
      id: string;
    }
  ).id;
  await page.goto(`/c/${conv}`);
  await sendImage(page, `keep-${id}.png`);
  await sendImage(page, `gone-${id}.png`);
  const bubble = thread(page)
    .getByAltText(`gone-${id}.png`)
    .locator('xpath=ancestor::*[.//button[@aria-label="Add reaction"]][1]');
  await bubble.hover();
  await bubble.getByRole('button', { name: 'Add reaction' }).click();
  await bubble.getByRole('button', { name: 'retract message' }).click();
  await expect(thread(page).getByAltText(`gone-${id}.png`)).toHaveCount(0, { timeout: 10_000 });
  await openInfo(page);
  await mediaTab(page).click();
  await expect(tiles(page)).toHaveCount(1, { timeout: 10_000 });
  await expect(tiles(page).first()).toHaveAttribute('title', `keep-${id}.png`);
});
