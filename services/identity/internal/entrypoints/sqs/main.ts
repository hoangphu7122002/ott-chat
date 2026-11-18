import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { parseStepReport } from '@identity/adapters/inbound/sqs/translate.js';
import { recordDeletionStep } from '@identity/application/delete-account.js';
import type { AccountDeletionRepository, Clock } from '@identity/application/ports.js';

/**
 * identity's SQS consumer (D-147): records each service's account-deletion
 * report and, when the last one is in, removes the sign-in. Same shape as every
 * consumer here — partial batch failures, an unknown type acknowledged rather
 * than failed. Recording is idempotent, so a redelivery changes nothing.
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

export interface IdentityConsumerDeps {
  readonly deletions: AccountDeletionRepository;
  readonly clock: Clock;
}

function parseJsonBody(body: string): Result<unknown, AppError> {
  try {
    return ok(JSON.parse(body) as unknown);
  } catch {
    return err(invalid('sqs record body is not valid JSON'));
  }
}

async function processRecord(
  deps: IdentityConsumerDeps,
  record: SqsRecord,
): Promise<Result<'recorded' | 'completed' | 'ignored', AppError>> {
  const body = parseJsonBody(record.body);
  if (!body.ok) return body;
  const event = parseStepReport(body.value);
  if (!event.ok) return event;
  if (event.value === 'ignored') return ok('ignored');
  return recordDeletionStep(deps, {
    userId: event.value.userId,
    step: event.value.step,
    outcome: event.value.outcome,
    reason: event.value.reason,
  });
}

export function createHandler(deps: IdentityConsumerDeps) {
  return async function handler(event: SqsEvent): Promise<SqsBatchResponse> {
    const failures: { itemIdentifier: string }[] = [];
    for (const record of event.Records) {
      try {
        const outcome = await processRecord(deps, record);
        if (!outcome.ok) {
          console.error('identity sqs entrypoint: record failed', record.messageId, outcome.error);
          failures.push({ itemIdentifier: record.messageId });
        }
      } catch (cause) {
        console.error('identity sqs entrypoint: unhandled error', cause);
        failures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures: failures };
  };
}
