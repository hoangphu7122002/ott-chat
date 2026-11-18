import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { parseConsumedEvent } from '@chat/adapters/inbound/sqs/translate.js';
import {
  handleAccountDeleted,
  type HandleAccountDeletedPorts,
} from '@chat/application/handle-account-deleted.js';
import {
  recordDirectoryEvent,
  type RecordDirectoryEventPorts,
} from '@chat/application/record-directory-event.js';

/**
 * chat's SQS consumer: keeps `chat.users` and `chat.blocks` current from
 * identity's events (D-129), and erases an account's chat data when identity
 * says it was deleted (D-147). Same shape as every consumer here — partial
 * batch failures, an unknown type acknowledged rather than failed.
 */
export interface SqsRecord {
  readonly messageId: string;
  readonly body: string;
  /** SQS's own, a string. How many times this message has been delivered (D-147's last-attempt report). */
  readonly attributes?: { readonly ApproximateReceiveCount?: string };
}

export interface SqsEvent {
  readonly Records: readonly SqsRecord[];
}

export interface SqsBatchResponse {
  readonly batchItemFailures: readonly { readonly itemIdentifier: string }[];
}

export type ChatConsumerDeps = RecordDirectoryEventPorts & { readonly deletion: HandleAccountDeletedPorts };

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
  deps: ChatConsumerDeps,
  record: SqsRecord,
): Promise<Result<'applied' | 'stale' | 'ignored' | 'erased', AppError>> {
  const body = parseJsonBody(record.body);
  if (!body.ok) return body;
  const event = parseConsumedEvent(body.value);
  if (!event.ok) return event;
  if (event.value === 'ignored') return ok('ignored');
  if (event.value.stream === 'accountDeleted') {
    const erased = await handleAccountDeleted(deps.deletion, event.value.event, attemptOf(record));
    return erased.ok ? ok('erased') : erased;
  }
  return recordDirectoryEvent(deps, event.value.event);
}

export function createHandler(deps: ChatConsumerDeps) {
  return async function handler(event: SqsEvent): Promise<SqsBatchResponse> {
    const failures: { itemIdentifier: string }[] = [];
    for (const record of event.Records) {
      try {
        const outcome = await processRecord(deps, record);
        if (!outcome.ok) failures.push({ itemIdentifier: record.messageId });
      } catch (cause) {
        console.error('chat sqs entrypoint: unhandled error', cause);
        failures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures: failures };
  };
}
