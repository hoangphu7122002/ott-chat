/**
 * The **synchronous** half of moderation (D-116, tier 1).
 *
 * This is the only part of moderation another service may run, and it is
 * published here rather than kept in `internal/domain/` for exactly that
 * reason: `contract/` is what a service is allowed to depend on (rule 4).
 *
 * ### Why a pure function is a safe thing to publish
 *
 * Everything else moderation does is asynchronous and belongs on the far side
 * of the bus — `chat` publishes an event and does not know who listens, which
 * is what release #5 bought and what this must not undo. What makes *this*
 * different is that it has no I/O, no state, no clock and no failure mode: it
 * is a decision, not a call. `chat` running it inline cannot fail, cannot be
 * slow, and cannot make chat depend on moderation being alive.
 *
 * ### Tier 1 is deliberately a **subset** of what moderation knows
 *
 * The terms below are the cheap, exact, high-confidence ones — the kind you
 * can afford to run on the write path of every message ever sent. Moderation's
 * own list (`internal/domain/banned-terms.ts`) is this plus whatever it can
 * afford to be slower and cleverer about, and it stays the net that catches:
 *
 * - messages sent before this policy was deployed
 * - messages sent by an environment that has no policy configured
 * - DLQ replays
 * - anything tier 1 is too cheap to detect
 *
 * A message caught here is never stored, so tier 2 never sees it. That is the
 * point: the window where a recipient could see it does not exist.
 */
export const TIER_1_BANNED_TERMS: readonly string[] = ['idiot', 'scam', 'stupid'];

/**
 * Case-insensitive substring match. Returns the matched term (lower-cased,
 * exactly as recorded — callers quote it) or `null`.
 *
 * Substring, not word-boundary: "scammer" flags on "scam" too. A false
 * positive costs a sender one "why was this rejected?"; a false negative is
 * the thing FR-7.1 exists to catch.
 */
export function findTier1Term(text: string): string | null {
  const lower = text.toLowerCase();
  for (const term of TIER_1_BANNED_TERMS) {
    if (lower.includes(term)) return term;
  }
  return null;
}
