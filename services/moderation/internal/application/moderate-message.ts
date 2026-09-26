import { ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { findTier1Term } from '@moderation/contract/policy.js';
import { findTier2Term } from '@moderation/domain/banned-terms.js';

/**
 * Both tiers, joined here rather than in `domain/` — rule 1 forbids the domain
 * importing even this service's own `contract/`, and it is right to: which
 * tiers this consumer checks is a policy decision about how it behaves, not
 * something the word list gets to know.
 *
 * Tier 1 is checked first because `chat` already ran it inline (D-116), so a
 * message reaching here containing a tier-1 term is *information*: it was sent
 * before the policy was deployed, by an environment with no policy configured,
 * or replayed from a DLQ. The net still has to catch it.
 */
const findBannedTerm = (text: string): string | null => findTier1Term(text) ?? findTier2Term(text);
import type { ProcessedEventsRepository, RetractionClient } from './ports.js';

/** This consumer's own key into the shared `(eventId, handler)` table (D-56). */
export const HANDLER_NAME = 'moderation';

export interface ModerateMessageInput {
  readonly eventId: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly senderId: string;
  /**
   * The text scanned for a banned term. Today this is `MessageSentEvent.preview`
   * — the only text chat's event carries (FR-7.1's known limitation; see the
   * follow-up ticket linked from this PR for scanning the full body instead).
   */
  readonly text: string;
}

/**
 * FR-7.1/FR-7.2, run once per `MessageSent` event. `senderId` is carried
 * through even though nothing here reads it yet — the acceptance criterion
 * "the sender is told why" is only half solved by the retract reason
 * travelling to `chat` (see `RetractionClient`'s docstring); once chat can
 * notify the sender directly, this is the field that call needs.
 */
export const moderateMessage = async (
  ports: { processedEvents: ProcessedEventsRepository; retraction: RetractionClient },
  input: ModerateMessageInput,
): Promise<Result<void, AppError>> => {
  // A read, not an insert. The insert moved to the end of this function; doing
  // both here is what used to make a failed retraction unrecoverable.
  const seen = await ports.processedEvents.hasProcessed(input.eventId, HANDLER_NAME);
  if (!seen.ok) return seen;
  if (seen.value) return ok(undefined);

  const term = findBannedTerm(input.text);

  if (term !== null) {
    const retracted = await ports.retraction.retract(
      input.conversationId,
      input.messageId,
      `contains a banned term: "${term}"`,
    );

    // A message that is already gone is not a failure. The outcome this
    // consumer wanted — that message not being readable — already holds, and
    // retrying would spend all four deliveries and park the record in the DLQ
    // for a human to look at and find nothing wrong.
    if (!retracted.ok && retracted.error.code !== ErrorCode.NotFound) return retracted;
  }

  // **Marked last, not first.** It used to be first, and that was a silent
  // hole rather than a trade-off: a retraction that failed afterwards left the
  // event marked, so SQS's redelivery found it already processed and returned
  // success — the message was deleted from the queue, the violating message
  // stayed up, and nothing ever reached the DLQ.
  //
  // Marking after the effect makes at-least-once delivery safe instead of
  // merely quiet. Two deliveries racing past the read above both retract, and
  // both are idempotent — the scan is a string search, and chat keeps the
  // first retraction's reason. The row now means "fully handled" rather than
  // "seen once".
  const marked = await ports.processedEvents.markProcessed(input.eventId, HANDLER_NAME);
  if (!marked.ok) return marked;

  return ok(undefined);
};
