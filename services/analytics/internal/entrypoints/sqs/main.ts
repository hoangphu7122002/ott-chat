import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { parseAnalyticsEvent } from '@analytics/adapters/inbound/sqs/translate.js';
import {
  handleAccountDeleted,
  type HandleAccountDeletedPorts,
} from '@analytics/application/handle-account-deleted.js';
import { recordChatEvent, type RecordChatEventPorts } from '@analytics/application/record-chat-event.js';
import {
  recordDirectoryEvent,
  type RecordDirectoryEventPorts,
} from '@analytics/application/record-directory-event.js';

/**
 * A minimal, hand-written slice of the SQS event/result shape — just the
 * fields this handler reads or writes. Not a dependency (`@types/aws-lambda`
 * is not in this service's manifest, and rule 6 forbids naming it outside
 * `entrypoints/`/`adapters/outbound/` anyway), so this is the whole contract.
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

export type AnalyticsDeps = RecordChatEventPorts &
  RecordDirectoryEventPorts & { readonly deletion: HandleAccountDeletedPorts };

function parseJsonBody(body: string): Result<unknown, AppError> {
  try {
    return { ok: true, value: JSON.parse(body) as unknown };
  } catch {
    return err(invalid('sqs record body is not valid JSON'));
  }
}

const attemptOf = (record: SqsRecord): number => {
  const count = Number(record.attributes?.ApproximateReceiveCount ?? '1');
  return Number.isFinite(count) && count >= 1 ? count : 1;
};

async function processRecord(
  deps: AnalyticsDeps,
  record: SqsRecord,
  onError: (cause: unknown) => void,
): Promise<Result<'applied' | 'duplicate' | 'ignored' | 'stale' | 'erased', AppError>> {
  try {
    const rawBody = parseJsonBody(record.body);
    if (!rawBody.ok) return rawBody;

    const event = parseAnalyticsEvent(rawBody.value);
    if (!event.ok) return event;

    // An event type this consumer does not roll up — acknowledged, not
    // failed. Reporting it as a batch item failure would redeliver it four
    // times and park it in the DLQ for a human to find nothing wrong with.
    if (event.value === 'ignored') return ok('ignored' as const);

    if (event.value.stream === 'accountDeleted') {
      const erased = await handleAccountDeleted(deps.deletion, event.value.event, attemptOf(record));
      return erased.ok ? ok('erased' as const) : erased;
    }
    return event.value.stream === 'directory'
      ? await recordDirectoryEvent(deps, event.value.event)
      : await recordChatEvent(deps, event.value.event);
  } catch (cause) {
    onError(cause);
    return err(invalid('unexpected error processing sqs record'));
  }
}

/**
 * AGENTS rule 9: idempotent, and never fails the whole batch for one bad
 * record — `batchItemFailures` names only the records that actually failed,
 * so SQS redelivers just those. Claim-and-increment happens atomically one
 * layer down, in `AnalyticsWriter.apply` (D-56, FR-6.7); this layer's job is
 * isolation per record.
 *
 * The deployed entrypoint wires the real dependencies:
 *
 *   export const handler = createHandler({
 *     analytics: createAnalyticsWriter(db),
 *   });
 *
 * — with the pool initialised at that module's top level (AGENTS rule 8).
 */
export function createHandler(deps: AnalyticsDeps) {
  return async function handler(event: SqsEvent): Promise<SqsBatchResponse> {
    const failures: { itemIdentifier: string }[] = [];

    for (const record of event.Records) {
      const outcome = await processRecord(deps, record, (cause) => {
        console.error('analytics sqs entrypoint: unhandled error', cause);
      });
      if (!outcome.ok) failures.push({ itemIdentifier: record.messageId });
    }

    return { batchItemFailures: failures };
  };
}
