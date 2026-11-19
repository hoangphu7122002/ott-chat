import { PublishCommand, type SNSClient } from '@aws-sdk/client-sns';
import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { EventEnricher, EventPublisher } from '@chat/application/ports.js';

/**
 * Puts one event on the topic every consumer this release adds will
 * subscribe to (release #5, T0/T1) — chat never learns who is listening.
 *
 * Takes the client (and the topic to publish to) as constructor arguments —
 * same rule every outbound adapter here follows, never a module singleton
 * (see `connections/connection-poster.ts`).
 *
 * `MessageAttributes.type` carries the same discriminant the envelope body
 * already has, duplicated onto the attribute SNS itself can filter on — so a
 * queue's subscription can ask for `MessageSent` only, without a consumer
 * that has to open every message just to throw most of them away (D-48: SNS
 * Standard, not FIFO, so ordering is never assumed here either).
 *
 * A publish failure becomes an `err`, exactly like every adapter here — never
 * thrown — but `EventPublisher`'s own contract (`ports.ts`) is what makes
 * that failure harmless: the caller must never let it reach its own `Result`.
 *
 * `enrich` adds the state consumers need (D-129, `store/event-enricher.ts`). A
 * failure to enrich is a failure to publish — the same best-effort `Result`
 * the port already promises — never a thin event sent in its place, which
 * realtime could not deliver.
 *
 * **Every failure is logged here** (availability audit 2026-11, F2). The
 * callers drop the `Result` by contract, so before this an event that never
 * reached SNS left no trace at all: the message was saved, nobody else saw it
 * live, nobody got a notification, and the logs were silent. The log carries
 * the event's type and ids and the error, never the message body or preview.
 * `logFailure` is injectable for tests only.
 */
export type PublishFailureLog = (message: string, fields: Record<string, unknown>) => void;

const logToConsole: PublishFailureLog = (message, fields) => console.error(message, fields);

export const createEventPublisher = (
  client: SNSClient,
  topicArn: string,
  enrich: EventEnricher,
  logFailure: PublishFailureLog = logToConsole,
): EventPublisher => {
  const report = (stage: 'enrich' | 'sns', draft: ChatEvent, error: AppError): void =>
    logFailure('chat event was not published', {
      stage,
      eventType: draft.type,
      eventId: draft.eventId,
      conversationId: draft.conversationId,
      error: error.message,
      ...(error.detail === undefined ? {} : { detail: error.detail }),
    });

  return {
    async publish(draft: ChatEvent): Promise<Result<void, AppError>> {
      const enriched = await enrich(draft);
      if (!enriched.ok) {
        report('enrich', draft, enriched.error);
        return enriched;
      }
      const event = enriched.value;
      try {
        await client.send(
          new PublishCommand({
            TopicArn: topicArn,
            Message: JSON.stringify(event),
            MessageAttributes: {
              type: { DataType: 'String', StringValue: event.type },
            },
          }),
        );
        return ok(undefined);
      } catch (error) {
        const name = error instanceof Error ? error.name : undefined;
        const message = error instanceof Error ? error.message : 'unknown SNS error';
        const failure = appError(
          ErrorCode.Internal,
          `publish: ${message}`,
          name === undefined ? undefined : { errorName: name },
        );
        report('sns', draft, failure);
        return err(failure);
      }
    },
  };
};
