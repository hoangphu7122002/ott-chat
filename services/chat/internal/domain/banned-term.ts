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
 * The price is real and deliberate: folding makes the list match more than the words as
 * typed, and a term whose folded form is also an ordinary word will flag that word.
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

/**
 * Substring match of `text` against the folded form of every term. Returns the matched term as
 * the admin wrote it (callers quote it back to the sender) or `null`.
 *
 * Substring, not word-boundary, for the reason D-116 gave: a false positive costs a sender one
 * "why was this rejected?"; a false negative is what FR-7.1 exists to catch. A plain
 * case-insensitive match is a subset of the folded one (folding only removes distinctions), so one
 * comparison covers both "as typed" and "without accents".
 */
export const findBannedTerm = (text: string, terms: readonly MatchableTerm[]): string | null => {
  if (terms.length === 0) return null;
  const folded = foldForMatching(text);
  for (const candidate of terms) {
    if (candidate.normalized.length > 0 && folded.includes(candidate.normalized)) return candidate.term;
  }
  return null;
};
