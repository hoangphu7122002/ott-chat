/**
 * FR-7.1 — a message containing a banned term is flagged. The list itself is a
 * business rule (a moderator has strong opinions about which words are on it),
 * so it lives here in `domain/`, never in `kernel/` or `platform/` (rule 19).
 *
 * Hand-picked and small on purpose: this release proves detect-and-retract
 * works end to end (`course/MAPPING.md` §7 Q4), not that the list is complete.
 * Growing it, or loading it from somewhere configurable, is a later ticket's
 * job and does not change this function's shape.
 */
const BANNED_TERMS: readonly string[] = ['idiot', 'scam', 'stupid'];

/**
 * Case-insensitive substring match against `BANNED_TERMS`. Returns the term
 * that matched (lower-cased, exactly as recorded — this is what the retract
 * reason quotes), or `null` when nothing matches.
 *
 * Substring, not word-boundary: "scammer" flags on "scam" too, and a false
 * positive here costs a sender a "why was this retracted?" question, while a
 * false negative is the thing FR-7.1 exists to catch.
 */
export function findBannedTerm(text: string): string | null {
  const lower = text.toLowerCase();
  for (const term of BANNED_TERMS) {
    if (lower.includes(term)) return term;
  }
  return null;
}
