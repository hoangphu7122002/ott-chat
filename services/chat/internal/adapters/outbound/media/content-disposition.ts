/**
 * Turns a client-claimed filename into a `Content-Disposition: attachment`
 * header value, safe to hand to S3 as a presigned-POST field (QA-7, FR-5.4).
 *
 * A document is "downloadable under its original filename" per FR-5.4, but
 * CloudFront+S3 never send `Content-Disposition` unless the object's own
 * metadata carries one — nothing forwards `<a download>` cross-origin. The
 * fix is to set it once, at upload time, as an object header S3 stores and
 * CloudFront passes straight through on every later GET.
 *
 * The header carries two representations at once (RFC 6266 + RFC 5987),
 * because no single one is both safe and correct for every name:
 * - `filename="…"` — an ASCII-only fallback, for a client that only reads that.
 * - `filename*=UTF-8''…` — the real name, percent-encoded, for one that reads it.
 *
 * The input is a name a client supplies before anything is stored — at
 * upload-url time, `verify` has not run yet — so it is never trusted as a
 * header value on its own: CRLF is stripped (this becomes a raw header
 * value; without this a filename could inject a second header), quotes and
 * path separators are stripped (a quote would break the quoted-string this
 * sits inside, and a path separator would make the fallback look like a
 * path once rendered), and the length is capped (a filename is not the
 * place for an unbounded string).
 */

/** Codepoints, not bytes — keeps a capped name from splitting a surrogate pair. */
const MAX_FILENAME_LENGTH = 150;

const sanitizeFilename = (raw: string): string => {
  const stripped = raw
    // Control characters, CR/LF included — the CRLF-injection case, plus
    // every other byte a header value has no business carrying.
    // eslint-disable-next-line no-control-regex -- deliberately matches C0 controls, not typoed unicode
    .replace(/[\x00-\x1f\x7f]/g, '')
    // Quotes would break the `filename="…"` quoted-string; path separators
    // would make the fallback look like a path once rendered.
    .replace(/["'\\/]/g, '')
    .trim();
  const capped = Array.from(stripped).slice(0, MAX_FILENAME_LENGTH).join('');
  return capped.length === 0 ? 'file' : capped;
};

/** The ASCII-only `filename="…"` fallback, for a client that ignores `filename*`. */
const toAsciiFallback = (sanitized: string): string => {
  const ascii = sanitized
    // Vietnamese diacritics (and any other combining-mark script) decompose
    // under NFKD into a base letter plus combining marks — "á" → "a" +
    // U+0301 — so dropping the marks below leaves the base letter behind
    // instead of losing the character outright.
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    // Anything still outside printable ASCII (a script NFKD does not
    // decompose, an emoji, …) becomes `_` rather than vanishing silently —
    // keeps the fallback roughly the same shape as the real name.
    .replace(/[^\x20-\x7e]/g, '_');
  return ascii.length === 0 ? 'file' : ascii;
};

/** RFC 5987 `attr-char` — the only bytes `ext-value` may carry unescaped. */
const isRfc5987AttrChar = (byte: number): boolean => {
  const char = String.fromCharCode(byte);
  return /^[A-Za-z0-9!#$&+\-.^_`|~]$/.test(char);
};

/** Percent-encodes the UTF-8 bytes of `value` that RFC 5987 does not allow unescaped. */
const encodeRfc5987 = (value: string): string =>
  Array.from(Buffer.from(value, 'utf8'))
    .map((byte) =>
      isRfc5987AttrChar(byte)
        ? String.fromCharCode(byte)
        : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`,
    )
    .join('');

/**
 * `filename` is whatever the client sent when it asked for an upload URL
 * (`MediaUploadUrlRequest.filename`) — sanitised here, never assumed safe.
 */
export const buildAttachmentContentDisposition = (filename: string): string => {
  const sanitized = sanitizeFilename(filename);
  const asciiFallback = toAsciiFallback(sanitized);
  const encoded = encodeRfc5987(sanitized);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
};
