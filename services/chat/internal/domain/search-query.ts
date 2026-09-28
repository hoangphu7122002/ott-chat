import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

export const MAX_SEARCH_QUERY_LENGTH = 100;

/**
 * What a member typed into search-in-conversation (D-123), and the words in
 * it. A value object: it cannot exist empty or over-long.
 *
 * `terms` are the runs of letters, combining marks and digits. Everything else
 * is a separator, which is also what makes a term safe to hand to a query
 * parser: no operator character survives the split. A query of only
 * punctuation is valid and has no terms; it matches nothing, rather than being
 * an error the user has to understand.
 *
 * NFC first, so a decomposed "Trần" (a base letter plus combining marks, as
 * some keyboards produce) is the same one term as a precomposed one, and the
 * length limit counts what the user sees.
 */
export interface SearchQuery {
  readonly text: string;
  readonly terms: readonly string[];
}

const SEPARATOR = /[^\p{L}\p{M}\p{N}]+/u;

export const createSearchQuery = (raw: string): Result<SearchQuery, AppError> => {
  const text = raw.normalize('NFC').trim();
  if (text.length === 0) return err(invalid('search query must not be empty'));
  if (text.length > MAX_SEARCH_QUERY_LENGTH) {
    return err(invalid(`search query must be at most ${MAX_SEARCH_QUERY_LENGTH} characters`));
  }
  const terms = text.split(SEPARATOR).filter((term) => term.length > 0);
  return ok({ text, terms });
};
