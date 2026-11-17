import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { thread } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';

/** qa11-browse helpers (release #11, C4 / D-123). Not a spec. */

export const PNG_2X2 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAF0lEQVQIW2P8z8Dwn4EIwDiqkL4KAWJ2BAU2i0G6AAAAAElFTkSuQmCC',
  'base64',
);

export function onePagePdf(title: string): Buffer {
  const stream = Buffer.from(`BT /F1 18 Tf 72 720 Td (${title}) Tj ET`, 'latin1');
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    ),
    Buffer.concat([
      Buffer.from(`<< /Length ${stream.length} >>\nstream\n`),
      stream,
      Buffer.from('\nendstream'),
    ]),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
  ];
  let out = Buffer.from('%PDF-1.4\n');
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out = Buffer.concat([out, Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
  });
  const start = out.length;
  const pad = (n: number) => n.toString().padStart(10, '0');
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`]
    .concat(offsets.map((o) => `${pad(o)} 00000 n \n`))
    .join('');
  return Buffer.concat([
    out,
    Buffer.from(xref),
    Buffer.from(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`),
  ]);
}

/** A 1-second H.264 mp4, generated with ffmpeg once per machine. */
export function smallMp4(): Buffer {
  const path = join(tmpdir(), 'qa11-browse-1s.mp4');
  if (!existsSync(path)) {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=160x120:rate=10',
        '-t',
        '1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        path,
      ],
      { stdio: 'ignore' },
    );
  }
  return readFileSync(path);
}

export const fileInput = (page: Page) => thread(page).locator('input[type="file"]');

export async function sendImage(page: Page, name: string): Promise<void> {
  await fileInput(page).setInputFiles({ name, mimeType: 'image/png', buffer: PNG_2X2 });
  await thread(page).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(thread(page).getByAltText(name)).toBeVisible({ timeout: 20_000 });
}
export async function sendPdf(page: Page, name: string): Promise<void> {
  await fileInput(page).setInputFiles({ name, mimeType: 'application/pdf', buffer: onePagePdf(name) });
  await thread(page).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(thread(page).getByRole('link', { name })).toBeVisible({ timeout: 20_000 });
}
export async function sendVideo(page: Page, name: string, api: Api, conv: string): Promise<void> {
  const before = await countKind(api, conv, 'video');
  await fileInput(page).setInputFiles({ name, mimeType: 'video/mp4', buffer: smallMp4() });
  await thread(page).getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => countKind(api, conv, 'video'), { timeout: 30_000 }).toBe(before + 1);
}
async function countKind(api: Api, conv: string, kind: string): Promise<number> {
  const r = (await api.get(`/conversations/${conv}/messages?limit=50`)) as { items: { kind: string }[] };
  return r.items.filter((m) => m.kind === kind).length;
}

export async function openInfo(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Conversation info' }).click();
  await expect(page.getByRole('tablist', { name: 'Shared in this conversation' })).toBeVisible();
}
export const mediaTab = (page: Page) => page.getByRole('tab', { name: 'Photos/Videos' });
export const filesTab = (page: Page) => page.getByRole('tab', { name: 'Files' });
export const galleryPanel = (page: Page) => page.getByRole('tabpanel');
export const tiles = (page: Page) =>
  galleryPanel(page).locator('a[aria-label^="Photo, "], a[aria-label^="Video, "]');
export const searchBox = (page: Page) =>
  page.getByRole('searchbox', { name: 'Search messages in this conversation' });
export const results = (page: Page) =>
  page.getByRole('button', { name: /^Message from .*Show it in the chat$/ });

export async function sendText(api: Api, conv: string, body: string): Promise<{ id: string; seq: number }> {
  return (await api.post(`/conversations/${conv}/messages`, {
    clientMsgId: crypto.randomUUID(),
    kind: 'text',
    body,
  })) as { id: string; seq: number };
}

/** Scroll the tab panel's scroll container to the bottom until the count stops growing. */
export async function scrollDrawerToEnd(page: Page, loc: ReturnType<typeof tiles>): Promise<number> {
  let last = -1;
  for (let i = 0; i < 20; i++) {
    const n = await loc.count();
    if (n === last) break;
    last = n;
    await loc.last().scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(700);
  }
  return loc.count();
}
