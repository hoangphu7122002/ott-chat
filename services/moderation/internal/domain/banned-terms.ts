/**
 * The terms only the **asynchronous** tier knows (D-116).
 *
 * FR-7.1's list is a business rule — a moderator has strong opinions about
 * which words are on it — so it lives in this service, never in `kernel/` or
 * `platform/` (rule 19).
 *
 * ### Why this file holds only half the list
 *
 * `contract/policy.ts` publishes the cheap exact terms, because `chat` runs
 * those inline before storing a message: caught there, a message is never
 * sent, so no recipient can see it. This file holds what is left — the terms
 * the synchronous tier does not carry.
 *
 * The two halves are joined in `application/moderate-message.ts`, not here,
 * and that is rule 1 doing its job rather than an inconvenience: `domain/` may
 * import nothing but the standard library and `@ott/kernel`, including from
 * this service's own `contract/`. Composing the two tiers is a *policy*
 * decision about how this consumer behaves, which is a use case's business.
 * The domain gets to say only what it knows.
 */
const TIER_2_ONLY_TERMS: readonly string[] = ['fraud', 'rubbish'];

/**
 * Case-insensitive substring match against the terms only this tier carries.
 * Returns the matched term (lower-cased, exactly as recorded — the retract
 * reason quotes it) or `null`.
 *
 * Substring, not word-boundary: "fraudster" flags on "fraud" too. A false
 * positive costs a sender one "why was this retracted?"; a false negative is
 * the thing FR-7.1 exists to catch.
 */
export function findTier2Term(text: string): string | null {
  const lower = text.toLowerCase();
  for (const term of TIER_2_ONLY_TERMS) {
    if (lower.includes(term)) return term;
  }
  return null;
}
