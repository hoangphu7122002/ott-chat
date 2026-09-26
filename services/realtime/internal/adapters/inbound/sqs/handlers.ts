import type { AppError, Result } from '@ott/kernel';
import { handleMessageSent } from '@realtime/application/handle-message-sent.js';
import type {
  ConnectionPoster,
  ConnectionRepository,
  EventStore,
  MembershipRepository,
  MessageRepository,
} from '@realtime/application/ports.js';
import { parseEventBody } from './translate.js';

export interface RealtimeDeps {
  readonly events: EventStore;
  readonly messages: MessageRepository;
  readonly memberships: MembershipRepository;
  readonly connections: ConnectionRepository;
  readonly poster: ConnectionPoster;
}

/**
 * One SQS record, start to finish: parse, then act — there is only one
 * event type this consumer cares about (`MessageSent`; `ReactionAdded` is
 * `notification`'s and `moderation`'s concern, not a socket frame). Returning
 * a `Result` rather than throwing is what lets the entrypoint
 * (`entrypoints/sqs/main.ts`) turn a failure into one `batchItemFailures`
 * entry without the rest of the batch being affected.
 */
export async function processRecord(deps: RealtimeDeps, body: string): Promise<Result<void, AppError>> {
  const parsed = parseEventBody(body);
  if (!parsed.ok) return parsed;
  if (parsed.value === 'ignored') return { ok: true, value: undefined };

  return handleMessageSent(deps, parsed.value);
}
