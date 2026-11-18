import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { apiFor, groupWith, history, runId, signedInPage, tokenOf, AN, BINH } from '@e2e/support/fixtures';
import { MEDIA } from './ui-support';

/** FR-5.2 / 5.3 / 5.4 / 5.9 — media content types through the real UI. */

/**
 * Three of these five need the media routes and two do not. The dev server
 * gates `…/media/upload-url` and `…/media/view-url` on four `MEDIA_*`
 * variables `make env-local` does not write, so anything that actually uploads
 * fails at the upload step, before its assertion. The two *refusal* tests are
 * client-side validation that never reaches the network, so they stay on.
 * Opt in with `E2E_MEDIA=1` against a stack that has them (see ui-support.ts).
 */
const needsMediaRoutes = () =>
  test.skip(
    !MEDIA,
    'media routes need MEDIA_BUCKET / MEDIA_CDN_DOMAIN / MEDIA_KEY_PAIR_ID / MEDIA_PRIVATE_KEY, which the local dev server does not have (ADR-004); set E2E_MEDIA=1 where they exist',
  );

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from(
  '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

/**
 * What the user sent, without the group's own lines. Since release #11
 * (D-121) creating the group and adding Binh each write a `kind: 'system'`
 * message, so a new group's history is no longer empty. "Refused before
 * upload" means no message of the user's reached the server.
 */
async function sentMessages(api: Parameters<typeof history>[0], conversationId: string) {
  return (await history(api, conversationId)).filter(
    (m) => (m as unknown as { kind?: string }).kind !== 'system',
  );
}

async function open(page: Page, conversationId: string) {
  await page.goto(`/c/${conversationId}`);
  await expect(page.getByPlaceholder('Message')).toBeVisible();
}

function logMessagePosts(page: Page, sink: string[]) {
  page.on('requestfinished', async (req) => {
    const p = new URL(req.url()).pathname;
    if (!/\/api\/v1\//.test(p) || req.method() === 'GET') return;
    const res = await req.response();
    sink.push(
      `${req.method()} ${p} ${(req.postData() ?? '').slice(0, 300)} -> ${res?.status()} ${((await res?.text().catch(() => '')) ?? '').slice(0, 200)}`,
    );
  });
}

test('FR-5.2 · image upload shows a thumbnail, also after reload and for the other user', async ({
  browser,
  request,
}) => {
  needsMediaRoutes();
  test.setTimeout(90000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-img-${id}`, [BINH]);
  const wire: string[] = [];
  logMessagePosts(an, wire);
  await open(an, conversationId);

  const name = `pic-${id}.png`;
  await an.locator('input[type="file"]').setInputFiles({ name, mimeType: 'image/png', buffer: PNG_1PX });
  await an.getByRole('button', { name: 'Send', exact: true }).click();
  const img = an.locator(`img[alt="${name}"]`);
  let shown = true;
  try {
    await expect(img).toBeVisible({ timeout: 20000 });
    await expect
      .poll(() => img.evaluate((e) => (e as HTMLImageElement).naturalWidth), { timeout: 10000 })
      .toBeGreaterThan(0);
  } catch {
    shown = false;
  }

  console.log(
    `[FR-5.2] thumbnail shown=${shown} alert=${await an.getByRole('alert').allInnerTexts()} wire=${JSON.stringify(wire, null, 1)}`,
  );
  expect(shown, 'image thumbnail must appear').toBeTruthy();

  await an.reload();
  await expect(an.locator(`img[alt="${name}"]`)).toBeVisible({ timeout: 20000 });

  const binh = await signedInPage(browser, BINH);
  await open(binh, conversationId);
  await expect(binh.locator(`img[alt="${name}"]`)).toBeVisible({ timeout: 20000 });
  const row = (await history(anApi, conversationId)).at(-1) as unknown as Record<string, unknown>;

  console.log(`[FR-5.2] stored row ${JSON.stringify(row)}`);
  expect(row.kind).toBe('image');
  await an.context().close();
  await binh.context().close();
});

test('FR-5.2 · image over 10 MB is refused before upload', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-bigimg-${id}`, [BINH]);
  const wire: string[] = [];
  logMessagePosts(an, wire);
  await open(an, conversationId);
  const big = Buffer.concat([PNG_1PX, Buffer.alloc(10 * 1024 * 1024 + 10)]);
  await an
    .locator('input[type="file"]')
    .setInputFiles({ name: `big-${id}.png`, mimeType: 'image/png', buffer: big });
  await expect(an.getByRole('alert')).toBeVisible({ timeout: 10000 });

  console.log(`[FR-5.2 big] alert=${await an.getByRole('alert').innerText()} wire=${JSON.stringify(wire)}`);
  expect(await sentMessages(anApi, conversationId)).toEqual([]);
  await an.context().close();
});

test('FR-5.4 · PDF downloads under its original filename', async ({ browser, request }) => {
  needsMediaRoutes();
  test.setTimeout(90000);
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-doc-${id}`, [BINH]);
  const wire: string[] = [];
  logMessagePosts(an, wire);
  await open(an, conversationId);
  const name = `Báo cáo ${id}.pdf`;
  await an.locator('input[type="file"]').setInputFiles({ name, mimeType: 'application/pdf', buffer: PDF });
  await an.getByRole('button', { name: 'Send', exact: true }).click();
  const link = an.locator('a[download]', { hasText: name });
  let shown = true;
  try {
    await expect(link).toBeVisible({ timeout: 20000 });
  } catch {
    shown = false;
  }

  console.log(
    `[FR-5.4] link shown=${shown} alert=${await an.getByRole('alert').allInnerTexts()} wire=${JSON.stringify(wire, null, 1)}`,
  );
  expect(shown).toBeTruthy();

  const binh = await signedInPage(browser, BINH);
  await open(binh, conversationId);
  const bl = binh.locator('a[download]', { hasText: name });
  await expect(bl).toBeVisible({ timeout: 20000 });
  const [download] = await Promise.all([binh.waitForEvent('download', { timeout: 15000 }), bl.click()]);
  const bytes = readFileSync((await download.path()) as string);

  console.log(
    `[FR-5.4] suggested=${JSON.stringify(download.suggestedFilename())} bytes=${bytes.length} same=${bytes.equals(PDF)}`,
  );
  expect(download.suggestedFilename()).toBe(name);
  expect(bytes.equals(PDF)).toBeTruthy();
  await an.context().close();
  await binh.context().close();
});

test('FR-5.3 / FR-5.8 · mp4 plays and seeks; poster generated', async ({ browser, request }, info) => {
  needsMediaRoutes();
  test.setTimeout(120000);
  const id = runId();
  const file = info.outputPath(`clip-${id}.mp4`);
  execSync(
    `ffmpeg -loglevel error -y -f lavfi -i testsrc=duration=20:size=160x120:rate=10 -c:v libx264 -pix_fmt yuv420p -movflags +faststart "${file}"`,
  );
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-vid-${id}`, [BINH]);
  const wire: string[] = [];
  logMessagePosts(an, wire);
  await open(an, conversationId);
  await an
    .locator('input[type="file"]')
    .setInputFiles({ name: `clip-${id}.mp4`, mimeType: 'video/mp4', buffer: readFileSync(file) });
  await an.getByRole('button', { name: 'Send', exact: true }).click();

  const binh = await signedInPage(browser, BINH);
  let ok = true;
  try {
    await expect(an.locator('video[src]')).toHaveCount(1, { timeout: 30000 });
  } catch {
    ok = false;
  }

  console.log(
    `[FR-5.3] video element=${ok} alert=${await an.getByRole('alert').allInnerTexts()} wire=${JSON.stringify(wire, null, 1)}`,
  );
  expect(ok).toBeTruthy();

  await open(binh, conversationId);
  const v = binh.locator('video[src]');
  await expect(v).toHaveCount(1, { timeout: 20000 });
  await v.evaluate((el) => {
    (el as HTMLVideoElement).muted = true;
  });
  const state = await v.evaluate(async (el) => {
    const video = el as HTMLVideoElement;
    await video.play();
    await new Promise((r) => setTimeout(r, 1500));
    const t1 = video.currentTime;
    video.currentTime = 15;
    await new Promise<void>((r) => {
      video.addEventListener('seeked', () => r(), { once: true });
      setTimeout(r, 8000);
    });
    return {
      t1,
      afterSeek: video.currentTime,
      poster: video.poster,
      error: video.error?.code ?? null,
      duration: video.duration,
    };
  });
  const row = (await history(anApi, conversationId)).at(-1);

  console.log(`[FR-5.3] playback ${JSON.stringify(state)} row=${JSON.stringify(row)}`);
  expect(state.error).toBeNull();
  expect(state.t1).toBeGreaterThan(0);
  expect(state.afterSeek).toBeGreaterThanOrEqual(14.5);
  expect(state.poster, 'FR-5.8 poster frame').not.toBe('');
  await an.context().close();
  await binh.context().close();
});

test('FR-5.3 · a non-mp4 video is refused', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const anApi = apiFor(request, await tokenOf(an));
  const conversationId = await groupWith(anApi, `qa-webm-${id}`, [BINH]);
  await open(an, conversationId);
  await an
    .locator('input[type="file"]')
    .setInputFiles({ name: `x-${id}.webm`, mimeType: 'video/webm', buffer: Buffer.alloc(100) });
  await expect(an.getByRole('alert')).toBeVisible({ timeout: 10000 });
  expect(await sentMessages(anApi, conversationId)).toEqual([]);
  await an.context().close();
});
