import { expect, test } from '@playwright/test';
import { signIn, thread, tokenOf } from './support/fixtures';

/**
 * The media round trip, end to end and through the browser (T16, release #6:
 * FR-5.2 … FR-5.4, FR-5.9, D-53).
 *
 * Until T16 the dev server gated media on four `MEDIA_*` variables nothing sets
 * locally, so both media routes answered 404 and the three attachment
 * renderers could only ever be tested by intercepting `/media/view-url` in
 * Playwright and feeding the component bytes by hand. That proves the
 * component and nothing else: not the presign, not the upload, not that the
 * bytes the browser later fetches are the bytes it sent.
 *
 * So this test refuses to intercept anything. It picks a real file in the real
 * composer, lets the browser POST it straight at storage, and then asserts on
 * what the `<img>` element actually decoded — `naturalWidth`, which is zero
 * for a broken image and cannot be faked by a rendered box that merely looks
 * right.
 *
 * **It needs the local stack running** (`make dev-up` for LocalStack, `make
 * dev` for the API), the same as every other spec here — `playwright.config.ts`
 * says why there is no `webServer` block to start one.
 */

/** A 2×2 opaque PNG. Inline so the suite carries no binary fixture. */
const PNG_2X2 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAF0lEQVQIW2P8z8Dwn4EIwDiqkL4KAWJ2BAU2i0G6AAAAAElFTkSuQmCC',
  'base64',
);

/**
 * A one-page PDF, written by hand rather than committed: `xref` offsets have to
 * match the bytes, so the file is assembled here where the offsets are counted
 * rather than trusted.
 */
function onePagePdf(title: string): Buffer {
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
  objects.forEach((body, index) => {
    offsets.push(out.length);
    out = Buffer.concat([out, Buffer.from(`${index + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
  });
  const start = out.length;
  const pad = (n: number) => n.toString().padStart(10, '0');
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`]
    .concat(offsets.map((offset) => `${pad(offset)} 00000 n \n`))
    .join('');
  return Buffer.concat([
    out,
    Buffer.from(xref),
    Buffer.from(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`),
  ]);
}

interface ConversationDto {
  readonly id: string;
}

interface MediaDto {
  readonly key: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly filename?: string;
}

interface MessageDto {
  readonly kind: string;
  readonly media?: MediaDto;
}

test('a file picked in the composer uploads, sends, and comes back as bytes the browser decodes', async ({
  page,
}) => {
  await signIn(page, 'an@example.com');
  const token = await tokenOf(page);
  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const conversation = await test.step('a group of its own (no screen for this yet)', async () => {
    const response = await page.request.post('/api/v1/conversations', {
      headers: { Authorization: `Bearer ${token}` },
      data: { kind: 'group', name: `e2e media ${runId}`, memberIds: [] },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()) as ConversationDto;
  });

  await page.goto(`/c/${conversation.id}`);
  await expect(thread(page)).toBeVisible();

  const fileInput = thread(page).locator('input[type="file"]');
  const imageName = `e2e-${runId}.png`;
  const documentName = `e2e-${runId}.pdf`;

  await test.step('pick an image — the browser uploads it, then Send posts the message', async () => {
    await fileInput.setInputFiles({ name: imageName, mimeType: 'image/png', buffer: PNG_2X2 });
    // The file waits as a chip until Send; Send enables once its upload is done.
    await thread(page).getByRole('button', { name: 'Send', exact: true }).click();
    await expect(thread(page).getByAltText(imageName)).toBeVisible({ timeout: 20_000 });
  });

  await test.step('pick a document', async () => {
    await fileInput.setInputFiles({
      name: documentName,
      mimeType: 'application/pdf',
      buffer: onePagePdf('ott-chat e2e'),
    });
    await thread(page).getByRole('button', { name: 'Send', exact: true }).click();
    // The **link**, not the text: the composer's own attachment chip shows the
    // same filename until it is sent, so a bare `getByText` goes
    // green before anything has been sent. Only the sent bubble is an anchor
    // carrying a signed href.
    await expect(thread(page).getByRole('link', { name: documentName })).toBeVisible({
      timeout: 20_000,
    });
  });

  await test.step('the stored rows carry keys under the sender’s own prefix (D-53, FR-5.9)', async () => {
    const response = await page.request.get(`/api/v1/conversations/${conversation.id}/messages?limit=50`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    const { items } = (await response.json()) as { items: MessageDto[] };

    const image = items.find((m) => m.kind === 'image');
    const document = items.find((m) => m.kind === 'document');
    expect(image?.media?.key, 'an image message with a key').toMatch(/^uploads\/[0-9a-f-]{36}\//);
    expect(document?.media?.key, 'a document message with a key').toMatch(/^uploads\/[0-9a-f-]{36}\//);

    // The server records what storage reports, never what the browser claimed
    // (`verify`'s HeadObject). These two numbers being the real ones is the
    // proof that the bytes reached storage at all.
    expect(image?.media?.sizeBytes).toBe(PNG_2X2.length);
    expect(image?.media?.contentType).toBe('image/png');
    expect(document?.media?.contentType).toBe('application/pdf');
  });

  await test.step('the <img> decoded real bytes — not a box that merely looks right', async () => {
    const decoded = await thread(page)
      .getByAltText(imageName)
      .evaluate((node) => {
        const img = node as HTMLImageElement;
        return { complete: img.complete, width: img.naturalWidth, height: img.naturalHeight };
      });
    expect(decoded).toEqual({ complete: true, width: 2, height: 2 });
  });

  await test.step('the viewing URL is signed, and is the only thing this cannot prove deployed', async () => {
    const src = await thread(page).getByAltText(imageName).getAttribute('src');
    expect(src).not.toBeNull();
    // Signed, not public — asserted on the query rather than on the host, so a
    // deployed `@smoke` run against CloudFront would read the same.
    expect(src ?? '').toMatch(/(X-Amz-Signature|Signature|Key-Pair-Id)=/);

    // Locally the signature is an **S3 presigned GET** against LocalStack, not
    // the CloudFront signature `viewUrl` produces in a deployed environment —
    // LocalStack's community edition has no CloudFront, and signing one anyway
    // would hand the browser a URL for a domain that does not resolve. The
    // substitution is `loadMediaDeps` in `tools/dev-server/main.ts`, where the
    // full list of what it therefore cannot prove is written down.
    if (new URL(src ?? '').port === '4566') {
      expect(src ?? '').toContain('X-Amz-Signature=');
    }
  });
});
