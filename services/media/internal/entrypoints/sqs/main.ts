import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { parseAccountDeleted } from '@media/adapters/inbound/sqs/translate.js';
import {
  handleAccountDeleted,
  type HandleAccountDeletedPorts,
} from '@media/application/handle-account-deleted.js';

/**
 * media's SQS consumer (D-147): removes a deleted account's objects from the
 * bucket. Same shape as every consumer here — partial batch failures, an unknown
 * type acknowledged rather than failed.
 */
export interface SqsRecord {
  readonly messageId: string;
  readonly body: string;
  /** SQS's own, a string: how many times this message has been delivered. */
  readonly attributes?: { readonly ApproximateReceiveCount?: string };
}

export interface SqsEvent {
  readonly Records: readonly SqsRecord[];
}

export interface SqsBatchResponse {
  readonly batchItemFailures: readonly { readonly itemIdentifier: string }[];
}

function parseJsonBody(body: string): Result<unknown, AppError> {
  try {
    return ok(JSON.parse(body) as unknown);
  } catch {
    return err(invalid('sqs record body is not valid JSON'));
  }
}

const attemptOf = (record: SqsRecord): number => {
  const count = Number(record.attributes?.ApproximateReceiveCount ?? '1');
  return Number.isFinite(count) && count >= 1 ? count : 1;
};

async function processRecord(
  deps: HandleAccountDeletedPorts,
  record: SqsRecord,
): Promise<Result<'purged' | 'ignored', AppError>> {
  const body = parseJsonBody(record.body);
  if (!body.ok) return body;
  const event = parseAccountDeleted(body.value);
  if (!event.ok) return event;
  if (event.value === 'ignored') return ok('ignored');
  const handled = await handleAccountDeleted(deps, event.value, attemptOf(record));
  return handled.ok ? ok('purged') : handled;
}

export function createHandler(deps: HandleAccountDeletedPorts) {
  return async function handler(event: SqsEvent): Promise<SqsBatchResponse> {
    const failures: { itemIdentifier: string }[] = [];
    for (const record of event.Records) {
      try {
        const outcome = await processRecord(deps, record);
        if (!outcome.ok) failures.push({ itemIdentifier: record.messageId });
      } catch (cause) {
        console.error('media sqs entrypoint: unhandled error', cause);
        failures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures: failures };
  };
}
