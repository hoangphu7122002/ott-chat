import type { BannedTermDto, BannedTermListDto } from '@chat/contract/api/admin';
import type { ApiError } from '@admin/api/errors';

/**
 * The banned-term page's rules (FR-7.1, D-187), pure. The server decides everything that matters
 * (`services/chat/internal/domain/banned-term.ts`); these only say what the page offers before
 * asking, and which sentence a refusal gets. The folding mirrors the server's, so a duplicate is
 * caught as the person types, not after a round trip — and the server still checks again.
 */

export type Limits = BannedTermListDto['limits'];

/** Used until the list has loaded and said what the server's limits are. */
export const DEFAULT_LIMITS: Limits = { minLength: 2, maxLength: 50, maxTerms: 500 };

/**
 * Mirrors `foldForMatching`: lower case, accents dropped, `đ` read as `d`, spaces collapsed.
 * `Đm`, `dm` and `ĐM` are one term; `địt  mẹ` and `dit me` are one term.
 */
export const foldTerm = (text: string): string =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();

/** What is sent for a typed term: trimmed, inner spaces collapsed (the server does the same). */
export const cleanTerm = (raw: string): string => raw.trim().replace(/\s+/g, ' ');

export type TermProblem = 'tooShort' | 'tooLong' | 'duplicate' | 'full';

/**
 * Checks a typed term before it is sent. `editingId` is the row being renamed: it may keep its own
 * folded form (fixing a capital or an accent is a rename, not a duplicate). A built-in term counts
 * as a duplicate too — it is on the list already, and always enforced.
 */
export function validateTerm(
  raw: string,
  items: readonly Pick<BannedTermDto, 'id' | 'term'>[],
  limits: Limits,
  editingId: string | null = null,
): { readonly term: string } | { readonly error: TermProblem } {
  const term = cleanTerm(raw);
  const length = [...term].length;
  const folded = foldTerm(term);
  if (length < limits.minLength || [...folded].length < limits.minLength) return { error: 'tooShort' };
  if (length > limits.maxLength) return { error: 'tooLong' };
  if (items.some((item) => item.id !== editingId && foldTerm(item.term) === folded)) {
    return { error: 'duplicate' };
  }
  if (
    editingId === null &&
    items.filter((item) => !item.id.startsWith('builtin:')).length >= limits.maxTerms
  ) {
    return { error: 'full' };
  }
  return { term };
}

/** Built-in rows are code: no Edit, no Delete. */
export const isLocked = (row: Pick<BannedTermDto, 'builtin'>): boolean => row.builtin;

/** The search box: the term, case- and accent-insensitive, so `dit` finds `Địt`. */
export function filterTerms<T extends Pick<BannedTermDto, 'term'>>(items: readonly T[], query: string): T[] {
  const needle = foldTerm(query);
  if (needle.length === 0) return [...items];
  return items.filter((item) => foldTerm(item.term).includes(needle));
}

/** How many editable terms there are, for "n of 500". */
export const customCount = (items: readonly Pick<BannedTermDto, 'builtin'>[]): number =>
  items.filter((item) => !item.builtin).length;

export type TermErrorKind = 'invalid' | 'duplicate' | 'notFound' | 'forbidden' | 'rateLimited' | 'generic';

/** 400 outside the limits, 409 a duplicate (or a built-in), 404 gone since the list loaded, 403, 429. */
export function classifyTermError(error: ApiError): TermErrorKind {
  switch (error.status) {
    case 400:
      return 'invalid';
    case 409:
      return 'duplicate';
    case 404:
      return 'notFound';
    case 403:
      return 'forbidden';
    case 429:
      return 'rateLimited';
    default:
      return 'generic';
  }
}
