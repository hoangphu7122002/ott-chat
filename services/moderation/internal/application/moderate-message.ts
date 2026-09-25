import { ok, type AppError, type Result } from '@ott/kernel';
import { findBannedTerm } from '@moderation/domain/banned-terms.js';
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
  const seen = await ports.processedEvents.markProcessed(input.eventId, HANDLER_NAME);
  if (!seen.ok) return seen;
  if (!seen.value) return ok(undefined);

  const term = findBannedTerm(input.text);
  if (term === null) return ok(undefined);

  return ports.retraction.retract(input.conversationId, input.messageId, `contains a banned term: "${term}"`);
};
