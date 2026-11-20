import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * FR-7.1, D-187 — a term an admin keeps on the banned list, and how text is matched against it.
 *
 * The built-in English terms (D-116) stay in code as a floor; these are the editable part. The
 * rules live here and not in a CHECK constraint (D-105): a length limit is a business rule.
 */

/** Shorter than this and a term matches half the language ("a", "ng"). */
export const BANNED_TERM_MIN_LENGTH = 2;
export const BANNED_TERM_MAX_LENGTH = 50;
/** A list this long is already slower than a send should be; it is also far beyond any real list. */
export const BANNED_TERMS_MAX = 500;

/** A term the matcher can use: what an admin typed, and its folded form (`foldForMatching`). */
export interface MatchableTerm {
  readonly term: string;
  readonly normalized: string;
}

export interface BannedTerm extends MatchableTerm {
  readonly id: string;
  /** identity.profiles.id of the admin, or null for a seeded term; no FK (D-104). */
  readonly createdBy: string | null;
  readonly createdAt: Date;
  readonly updatedBy: string | null;
  readonly updatedAt: Date;
}

/**
 * The one folding both sides of a comparison go through: lower case, whitespace runs collapsed,
 * Unicode decomposed with the combining marks dropped, and `đ` read as `d` (it has no
 * decomposition, so stripping marks alone leaves it).
 *
 * So `Địt Mẹ`, `dit me` and `địt  mẹ` fold to the same string, and so do `đm` and `dm`.
 * Folding makes a comparison blind to accents, so `findBannedTerm` uses it only for a phrase of
 * two or more words and always on whole words (D-187): one folded word is too often another word.
 */
export const foldForMatching = (text: string): string =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();

/** A term, validated: trimmed, inner whitespace collapsed, 2 to 50 characters, and folded to at least 2. */
export const createBannedTerm = (raw: string): Result<MatchableTerm, AppError> => {
  const term = raw.trim().replace(/\s+/g, ' ');
  const length = [...term].length;
  if (length < BANNED_TERM_MIN_LENGTH) {
    return err(invalid(`a banned term must be at least ${BANNED_TERM_MIN_LENGTH} characters`));
  }
  if (length > BANNED_TERM_MAX_LENGTH) {
    return err(invalid(`a banned term must be at most ${BANNED_TERM_MAX_LENGTH} characters`));
  }
  const normalized = foldForMatching(term);
  if ([...normalized].length < BANNED_TERM_MIN_LENGTH) {
    return err(invalid(`a banned term must be at least ${BANNED_TERM_MIN_LENGTH} letters`));
  }
  return ok({ term, normalized });
};

/** A word is a run of letters, digits and the combining marks that belong to them. */
const NON_WORD = /[^\p{L}\p{N}\p{M}]+/u;

const wordsOf = (text: string): string[] => text.split(NON_WORD).filter((word) => word.length > 0);

/** Lower case, precomposed, `đ` read as `d` — and nothing else: `chó` and `cho` stay different words. */
const lowerWords = (text: string): string[] =>
  wordsOf(text.toLowerCase().normalize('NFC').replace(/đ/g, 'd'));

/** Every accent dropped as well (`foldForMatching`), word by word. */
const foldedWords = (text: string): string[] => wordsOf(foldForMatching(text));

/** True when `needle` appears in `haystack` as consecutive whole words. */
const containsWords = (haystack: readonly string[], needle: readonly string[]): boolean => {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    if (needle.every((word, offset) => haystack[start + offset] === word)) return true;
  }
  return false;
};

/**
 * Word-boundary match of `text` against every term. Returns the matched term as the admin wrote
 * it (callers quote it back to the sender) or `null`.
 *
 * Text and term are split into words (letters and digits; everything else, punctuation and
 * spaces alike, separates), and a term matches only when its words appear as **consecutive whole
 * words** of the text. Two passes, cheapest claim first:
 *
 * 1. **As typed**, lower case, `đ` read as `d`. This is the only pass a one-word term gets, so
 *    `chó` never flags `cho` (give), `scam` flags `scam!` but not `scammer`, and `dm` and `đm`
 *    are one term.
 * 2. **Accents dropped on both sides**, only for a term of two or more words, and still on whole
 *    words. This is what catches `dit me may` for `địt mẹ mày` when someone types without
 *    accents. It is allowed for phrases only: two words that both fold onto a term are rare,
 *    while one folded word is often another word of the language (`chó` folds to `cho`).
 *
 * This replaces the substring match of D-187's first cut, which flagged `lý do không có tiền`
 * for `đồ khốn` (`do khon` is inside `do khong`) and `edit meeting` for `dit me`. The built-in
 * English terms (`ContentPolicy`, D-116) are still substrings and are not touched here.
 */
export const findBannedTerm = (text: string, terms: readonly MatchableTerm[]): string | null => {
  if (terms.length === 0) return null;
  const typed = lowerWords(text);
  let folded: string[] | null = null;
  for (const candidate of terms) {
    if (containsWords(typed, lowerWords(candidate.term))) return candidate.term;
    const foldedTerm = wordsOf(candidate.normalized);
    if (foldedTerm.length < 2) continue;
    folded ??= foldedWords(text);
    if (containsWords(folded, foldedTerm)) return candidate.term;
  }
  return null;
};
