import type { AppError, Result } from '@ott/kernel';
import { handleMessageSent } from '@notification/application/handle-message-sent.js';
import { handleReactionAdded } from '@notification/application/handle-reaction-added.js';
import type {
  Clock,
  ConversationMembership,
  EventStore,
  NotificationRepository,
} from '@notification/application/ports.js';
import { parseEventBody } from './translate.js';

export interface NotificationDeps {
  readonly events: EventStore;
  readonly membership: ConversationMembership;
  readonly notifications: NotificationRepository;
  readonly clock: Clock;
}

/**
 * One SQS record, start to finish: parse, then dispatch by `type`. Returning
 * a `Result` rather than throwing is what lets the entrypoint (`entrypoints/sqs/main.ts`)
 * turn a failure into one `batchItemFailures` entry without the rest of the
 * batch being affected.
 */
export async function processRecord(deps: NotificationDeps, body: string): Promise<Result<void, AppError>> {
  const parsed = parseEventBody(body);
  if (!parsed.ok) return parsed;
  if (parsed.value === 'ignored') return { ok: true, value: undefined };

  const event = parsed.value;
  if (event.type === 'MessageSent') return handleMessageSent(deps, event);
  return handleReactionAdded(deps, event);
}
