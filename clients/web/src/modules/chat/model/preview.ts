/**
 * The conversation row's second line, made safe to put on one line.
 *
 * The server already sends a preview with whitespace collapsed and capped at 120
 * characters (D-121), but three things reach this row that it never saw: the
 * `You: ` / `Name: ` prefix the client adds, a system line the client formats
 * itself from a group change, and a preview cached by an older build. CSS
 * `text-overflow` hides the overflow visually; this keeps the **string** one
 * line and bounded too, so the same text is safe as a `title`, in a
 * screen-reader announcement, and in the DOM (a 10k-character body is 10k
 * characters of DOM even when clipped).
 *
 * Pure: no DOM, no locale. Cuts on **grapheme** boundaries, not UTF-16 units — a
 * Vietnamese letter with its tone mark, or an emoji, must never be sliced in half
 * into a replacement glyph.
 */
export const PREVIEW_MAX_GRAPHEMES = 120;

const ELLIPSIS = '…';

function graphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

export function oneLinePreview(text: string, max: number = PREVIEW_MAX_GRAPHEMES): string {
  // Any run of whitespace — newline, tab, NBSP, a line separator — is one space.
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (max <= 0) return '';

  // A pure-ASCII/BMP string at or under the cap cannot exceed `max` graphemes,
  // so the common case never builds a segmenter.
  if (collapsed.length <= max) return collapsed;

  const parts = graphemes(collapsed);
  if (parts.length <= max) return collapsed;
  return `${parts
    .slice(0, max - 1)
    .join('')
    .trimEnd()}${ELLIPSIS}`;
}
