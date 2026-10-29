import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { parseDirectoryEvent } from '@chat/adapters/inbound/sqs/translate.js';
import {
  recordDirectoryEvent,
  type RecordDirectoryEventPorts,
} from '@chat/application/record-directory-event.js';

/**
 * chat's SQS consumer (D-129): keeps `chat.users` and `chat.blocks` current
 * from identity's events. Same shape as every consumer here — partial batch
 * failures, an unknown type acknowledged rather than failed.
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

export type ChatConsumerDeps = RecordDirectoryEventPorts;

function parseJsonBody(body: string): Result<unknown, AppError> {
  try {
    return ok(JSON.parse(body) as unknown);
  } catch {
    return err(invalid('sqs record body is not valid JSON'));
  }
}

async function processRecord(
  deps: ChatConsumerDeps,
  record: SqsRecord,
): Promise<Result<'applied' | 'stale' | 'ignored', AppError>> {
  const body = parseJsonBody(record.body);
  if (!body.ok) return body;
  const event = parseDirectoryEvent(body.value);
  if (!event.ok) return event;
  if (event.value === 'ignored') return ok('ignored');
  return recordDirectoryEvent(deps, event.value);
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
