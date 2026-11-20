import { processRecord, type RealtimeDeps } from '@realtime/adapters/inbound/sqs/handlers.js';
import { isPresenceRecord } from '@realtime/adapters/inbound/sqs/translate.js';

/**
 * A minimal, hand-written slice of the Lambda SQS event/result shape — just
 * the fields this handler reads or writes, same approach as
 * `services/notification/internal/entrypoints/sqs/main.ts` and
 * `services/chat/internal/entrypoints/http/main.ts`. Not a dependency
 * (`@types/aws-lambda` is not in this service's manifest).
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
 * The deployed entrypoint wires the real dependencies — see `lambda.ts` —
 * with the pool and API Gateway/DynamoDB clients created at that module's
 * top level (AGENTS rule 8).
 */
export function createHandler(deps: RealtimeDeps) {
  return async function handler(event: SqsEvent): Promise<SqsBatchResponse> {
    const failures: { itemIdentifier: string }[] = [];

    const run = async (record: SqsRecord): Promise<void> => {
      try {
        const result = await processRecord(deps, record.body);
        if (!result.ok) {
          console.error('realtime sqs entrypoint: record failed', record.messageId, result.error);
          failures.push({ itemIdentifier: record.messageId });
        }
      } catch (cause) {
        console.error('realtime sqs entrypoint: unhandled error', record.messageId, cause);
        failures.push({ itemIdentifier: record.messageId });
      }
    };

    // FR-3.10, D-181: a `PresenceChanged` "offline" waits out a debounce (up to 8 s) before it
    // sends anything. Started here but not awaited in line, so it never holds a chat message that
    // sits behind it in the same batch; the invocation still ends only when it has finished.
    const presenceRuns: Promise<void>[] = [];
    for (const record of event.Records) {
      if (isPresenceRecord(record.body)) presenceRuns.push(run(record));
      else await run(record);
    }
    await Promise.all(presenceRuns);

    return { batchItemFailures: failures };
  };
}
