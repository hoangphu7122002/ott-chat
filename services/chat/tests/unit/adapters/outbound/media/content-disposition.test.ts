import { describe, expect, it } from 'vitest';
import { buildAttachmentContentDisposition } from '@chat/adapters/outbound/media/content-disposition.js';

describe('buildAttachmentContentDisposition', () => {
  it('carries the plain name in both the ASCII fallback and the UTF-8 extended value', () => {
    const header = buildAttachmentContentDisposition('report.pdf');
    expect(header).toBe(`attachment; filename="report.pdf"; filename*=UTF-8''report.pdf`);
  });

  it('keeps spaces in both the fallback and the extended value (spaces percent-encode to %20, not +)', () => {
    const header = buildAttachmentContentDisposition('Monthly Report.pdf');
    expect(header).toContain('filename="Monthly Report.pdf"');
    expect(header).toContain("filename*=UTF-8''Monthly%20Report.pdf");
  });

  it('decomposes Vietnamese diacritics for the ASCII fallback but keeps them in the UTF-8 value', () => {
    const header = buildAttachmentContentDisposition('Báo cáo tháng 9.pdf');
    // The base letters survive into the ASCII fallback; the diacritics do not.
    expect(header).toContain('filename="Bao cao thang 9.pdf"');
    // The real name is preserved and percent-encoded for filename*.
    expect(header).toContain("filename*=UTF-8''B%C3%A1o%20c%C3%A1o%20th%C3%A1ng%209.pdf");
  });

  it('strips double and single quotes so the fallback cannot break out of its own quoted-string', () => {
    const header = buildAttachmentContentDisposition(`a"b'c.pdf`);
    // Exactly the well-formed `filename="…"; filename*=…` shape — no stray
    // quote or apostrophe left over from the input to break out of it.
    expect(header).toBe(`attachment; filename="abc.pdf"; filename*=UTF-8''abc.pdf`);
  });

  it('strips CR and LF, so a crafted filename cannot inject a second header line', () => {
    const header = buildAttachmentContentDisposition('evil.pdf\r\nSet-Cookie: pwned=1');
    expect(header).not.toContain('\r');
    expect(header).not.toContain('\n');
    expect(header).toContain('filename="evil.pdfSet-Cookie: pwned=1"');
  });

  it('strips path separators so the fallback cannot look like a path', () => {
    const header = buildAttachmentContentDisposition('../../etc/passwd\\evil.pdf');
    expect(header).not.toContain('/');
    expect(header).not.toContain('\\');
  });

  it('caps a very long name rather than carrying it unbounded', () => {
    const longName = `${'a'.repeat(500)}.pdf`;
    const header = buildAttachmentContentDisposition(longName);
    const match = /filename="([^"]*)"/.exec(header);
    expect(match).not.toBeNull();
    expect(match?.[1]?.length).toBeLessThanOrEqual(150);
  });

  it('falls back to a fixed name when sanitising leaves nothing behind', () => {
    const header = buildAttachmentContentDisposition('"""');
    expect(header).toContain('filename="file"');
    expect(header).toContain("filename*=UTF-8''file");
  });
});
