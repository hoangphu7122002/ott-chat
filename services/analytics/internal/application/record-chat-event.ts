import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { AppError, Result } from '@ott/kernel';
import type { AnalyticsWriter } from './ports.js';

export interface RecordChatEventPorts {
  readonly analytics: AnalyticsWriter;
}

/**
 * FR-6 intake, the seam between the SQS entrypoint and the port: exists so a
 * future rule that isn't the adapter's business (e.g. ignoring an event type
 * this consumer doesn't roll up) has somewhere to live without growing
 * `entrypoints/sqs/main.ts`. Today it does exactly what `apply` does — see
 * `ports.ts` for why claim-and-increment is one atomic call rather than steps
 * this function would otherwise sequence itself.
 *
 * FR-6.6 (new registrations per day) is not handled here — it is a query over
 * `identity.profiles.created_at`, not an event.
 */
export const recordChatEvent = async (
  ports: RecordChatEventPorts,
  event: ChatEvent,
): Promise<Result<'applied' | 'duplicate', AppError>> => ports.analytics.apply(event);
