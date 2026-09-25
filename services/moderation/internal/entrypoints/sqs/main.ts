import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import { moderateMessage } from '@moderation/application/moderate-message.js';
import type { ProcessedEventsRepository, RetractionClient } from '@moderation/application/ports.js';

/**
 * A minimal, hand-written slice of the SQS batch event/response shape — just
 * the fields this handler reads or writes, same reasoning as `identity`'s
 * `ApiGatewayHttpEvent` (`@types/aws-lambda` is not in this service's
 * manifest, and rule 6 forbids `adapters/inbound` — and by the same spirit,
 * this file — from naming `@aws-sdk` at all).
 */
export interface SqsRecord {
  readonly messageId: string;
  readonly body: string;
}

export interface SqsEvent {
  readonly Records: readonly SqsRecord[];
}

export interface SqsBatchResponse {
  readonly batchItemFailures: readonly { readonly itemIdentifier: string }[];
}

function isChatEvent(value: unknown): value is ChatEvent {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    (value as { type: unknown }).type !== undefined
  );
}

/**
 * One record at a time, and **never let one throw abort the batch**
 * (AGENTS rule 9): a record this handler cannot parse, or whose retraction
 * call fails, is reported in `batchItemFailures` by its own `messageId` —
 * SQS redelivers only that one, up to `maxReceiveCount`, then the DLQ. The
 * nine that succeeded are never retried.
 *
 * Only `MessageSent` is acted on; `ReactionAdded` (and anything this union
 * grows later) is acknowledged and ignored — this consumer has nothing to
 * say about a reaction.
 */
export function createHandler(deps: { processedEvents: ProcessedEventsRepository; retraction: RetractionClient }) {
  return async function handler(event: SqsEvent): Promise<SqsBatchResponse> {
    const failures: { itemIdentifier: string }[] = [];

    for (const record of event.Records) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(record.body) as unknown;
      } catch {
        failures.push({ itemIdentifier: record.messageId });
        continue;
      }

      if (!isChatEvent(parsed) || parsed.type !== 'MessageSent') continue;

      const result = await moderateMessage(deps, {
        eventId: parsed.eventId,
        conversationId: parsed.conversationId,
        messageId: parsed.messageId,
        senderId: parsed.senderId,
        text: parsed.preview,
      });
      if (!result.ok) failures.push({ itemIdentifier: record.messageId });
    }

    return { batchItemFailures: failures };
  };
}
