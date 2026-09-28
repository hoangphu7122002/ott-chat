import { moderateMessage, type ModerateMessageInput } from '@moderation/application/moderate-message.js';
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

/**
 * Validates every field `moderateMessage` reads, not just `type` — a value
 * that merely narrows to `MessageSentEvent` at the type level can still be
 * missing a field at runtime (a producer bug, an older/newer contract
 * version on the wire during a rolling deploy, a hand-replayed DLQ message).
 * `findBannedTerm` calls `.toLowerCase()` on `preview` unconditionally, so a
 * record parsed as "fine" but missing that field would otherwise throw
 * *inside* the loop below and reject the whole batch — exactly what
 * `batchItemFailures` exists to prevent for one bad record.
 */
function parseMessageSentEvent(value: unknown): ModerateMessageInput | null {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as Record<string, unknown>;
  if (candidate['type'] !== 'MessageSent') return null;

  const { eventId, conversationId, messageId, senderId, preview } = candidate;
  if (
    typeof eventId !== 'string' ||
    typeof conversationId !== 'string' ||
    typeof messageId !== 'string' ||
    typeof senderId !== 'string' ||
    typeof preview !== 'string'
  ) {
    return null;
  }

  return { eventId, conversationId, messageId, senderId, text: preview };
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
export function createHandler(deps: {
  processedEvents: ProcessedEventsRepository;
  retraction: RetractionClient;
}) {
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

      // Anything that isn't `MessageSent` (e.g. `ReactionAdded`, or a type
      // this union grows later) is acknowledged and ignored — this consumer
      // has nothing to say about it. That is different from a `MessageSent`
      // that fails to parse below, which is reported, not ignored.
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        (parsed as { type?: unknown }).type !== 'MessageSent'
      ) {
        continue;
      }

      // A system message (D-121) is a group change the server wrote: it has
      // no text to scan, and nobody may retract it. Acknowledged and ignored,
      // explicitly — never scanned, never marked processed, never failed.
      if ((parsed as { kind?: unknown }).kind === 'system') continue;

      const input = parseMessageSentEvent(parsed);
      if (input === null) {
        failures.push({ itemIdentifier: record.messageId });
        continue;
      }

      try {
        const result = await moderateMessage(deps, input);
        if (!result.ok) failures.push({ itemIdentifier: record.messageId });
      } catch {
        // Belt and suspenders: `parseMessageSentEvent` above is what should
        // prevent this, but a port throwing instead of returning a `Result`
        // (a bug elsewhere) must still land on this one record, never
        // escape the loop and fail records that already succeeded.
        failures.push({ itemIdentifier: record.messageId });
      }
    }

    return { batchItemFailures: failures };
  };
}
