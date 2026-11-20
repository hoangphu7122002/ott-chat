import { findBannedTerm } from '@chat/domain/banned-term.js';
import type { BannedTermSource, ContentPolicy } from './ports.js';

/**
 * The one banned-term check a send, an edit and a forward all run before anything is stored
 * (D-116 tier 1, D-187). Returns the term to quote back to the sender, or `null`.
 *
 * Two lists, in this order:
 *
 * 1. **The built-in floor** (`ContentPolicy`, code): sync, total, cannot be removed through the API.
 * 2. **The admin's terms** (`BannedTermSource`, `chat.banned_terms` behind a 60 s cache).
 *
 * **Fails open.** When the second list cannot be read, the answer is "no extra terms" and the
 * message goes through: a database that is slow or down must not stop people talking (FR-4.4), and
 * the asynchronous tier still retracts what the built-in list knows. The source logs the failure;
 * here it is simply not an error. Either port absent means that list is not checked.
 */
export const findPolicyViolation = async (
  ports: { policy?: ContentPolicy | undefined; bannedTerms?: BannedTermSource | undefined },
  texts: readonly string[],
): Promise<string | null> => {
  for (const text of texts) {
    const builtIn = ports.policy?.check(text) ?? null;
    if (builtIn !== null) return builtIn;
  }
  if (ports.bannedTerms === undefined) return null;

  const terms = await ports.bannedTerms.active();
  if (!terms.ok) return null;
  for (const text of texts) {
    const found = findBannedTerm(text, terms.value);
    if (found !== null) return found;
  }
  return null;
};
