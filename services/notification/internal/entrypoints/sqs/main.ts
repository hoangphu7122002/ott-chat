import { processRecord, type NotificationDeps } from '@notification/adapters/inbound/sqs/handlers.js';

/**
 * A minimal, hand-written slice of the Lambda SQS event/result shape — just
 * the fields this handler reads or writes, same approach as
 * `services/chat/internal/entrypoints/http/main.ts` and `.../ws/main.ts`.
 * Not a dependency (`@types/aws-lambda` is not in this service's manifest).
 */
export interface SqsRecord {
  readonly messageId: string;
  readonly body: string;
  /** SQS's own, a string: how many times this message has been delivered (D-147's last-attempt report). */
  readonly attributes?: { readonly ApproximateReceiveCount?: string };
}

export interface SqsEvent {
  readonly Records: readonly SqsRecord[];
}

export interface SqsBatchResponse {
  readonly batchItemFailures: readonly { readonly itemIdentifier: string }[];
}

/**
 * AGENTS rule 9 / plan §"three properties that are not optional": a consumer
 * must return `batchItemFailures` rather than throw or fail the whole batch.
 * Failing everything because one record was bad would re-deliver the records
 * that already succeeded, making their own idempotency carry weight it
 * should not have to.
 *
 * Each record is handled independently and defensively — an unexpected throw
 * from a port (not just a `Result` failure) is caught here too, so one
 * record's bug can never take the rest of the batch down with it.
 *
 * The deployed entrypoint wires the real dependencies:
 *
 *   export const handler = createHandler({
 *     events: createEventStore(db),
 * *     notifications: createNotificationRepository(db),
 *     clock: systemClock,
 *   });
 *
 * — with the pool created at that module's top level (AGENTS rule 8).
 */
export function createHandler(deps: NotificationDeps) {
  return async function handler(event: SqsEvent): Promise<SqsBatchResponse> {
    const failures: { itemIdentifier: string }[] = [];

    for (const record of event.Records) {
      try {
        const count = Number(record.attributes?.ApproximateReceiveCount ?? '1');
        const result = await processRecord(
          deps,
          record.body,
          Number.isFinite(count) && count >= 1 ? count : 1,
        );
        if (!result.ok) {
          console.error('notification sqs entrypoint: record failed', record.messageId, result.error);
          failures.push({ itemIdentifier: record.messageId });
        }
      } catch (cause) {
        console.error('notification sqs entrypoint: unhandled error', record.messageId, cause);
        failures.push({ itemIdentifier: record.messageId });
      }
    }

    return { batchItemFailures: failures };
  };
}
