/**
 * Is this message *only* emoji — one to three of them? Such a message is drawn
 * with no bubble, large, the way Zalo, Messenger and iMessage draw it (a sticker
 * rather than a sentence). Pure (ADR-007 §1): no React, no DOM.
 *
 * ## What counts as one emoji
 *
 * One **grapheme cluster** — `Intl.Segmenter` — so a family `👨‍👩‍👧`, a skin-toned
 * thumb `👍🏽`, a flag `🇻🇳` or a heart with its variation selector `❤️` is one,
 * where counting UTF-16 units or code points would call each of them several and
 * push a one-emoji message over the limit of three.
 *
 * Each cluster must contain `\p{Extended_Pictographic}` **and** be unambiguously
 * an emoji rather than text: Extended_Pictographic also covers `©`, `®`, `™` and
 * `↔`, which are letters-and-symbols in running text and would otherwise turn a
 * lone `™` into a 32px glyph. A cluster is accepted when it is emoji-presentation
 * by default (`😂`), is joined (`ZWJ`), carries the emoji variation selector
 * (`❤️`), or is a regional-indicator pair (a flag).
 *
 * Whitespace between emoji is ignored (`👍 👍` is two). Anything else — a digit,
 * a letter, punctuation, a fourth emoji — means "a message with text in it", and
 * the answer is `0`.
 */

const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
/** Emoji by default, or made emoji explicitly: presentation, ZWJ sequence, VS16. */
const EMOJI_FORM = /\p{Emoji_Presentation}|‍|️/u;
const FLAG = /^\p{Regional_Indicator}{2}$/u;
const BLANK = /^\s+$/u;

/** Past this many, a run of emoji is a message, not a reaction-sized glyph. */
export const MAX_EMOJI_ONLY = 3;

const segmenter: Intl.Segmenter | null =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function graphemes(text: string): string[] {
  // Without Segmenter (old WebViews) code points are the best available unit; a
  // ZWJ family then counts as several and falls back to an ordinary bubble —
  // wrong-but-safe, never a mangled message.
  return segmenter === null ? Array.from(text) : Array.from(segmenter.segment(text), (part) => part.segment);
}

function isEmoji(cluster: string): boolean {
  return FLAG.test(cluster) || (PICTOGRAPHIC.test(cluster) && EMOJI_FORM.test(cluster));
}

/** How many emoji the message is made of, `1`–`3`; `0` when it is anything else. */
export function emojiOnlyCount(body: string): number {
  const clusters = graphemes(body.trim()).filter((cluster) => !BLANK.test(cluster));
  if (clusters.length === 0 || clusters.length > MAX_EMOJI_ONLY) return 0;
  return clusters.every(isEmoji) ? clusters.length : 0;
}

/**
 * The size such a message is drawn at: 32px for one, 28px for two or three.
 * Written out in full (not composed) because Tailwind scans source text; the two
 * names are the `--text-emoji-lg` / `--text-emoji` tokens.
 */
export function emojiSizeClass(count: number): 'text-emoji-lg' | 'text-emoji' {
  return count === 1 ? 'text-emoji-lg' : 'text-emoji';
}
