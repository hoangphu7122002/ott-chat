import type { AppError, Result } from '@ott/kernel';
import { handleMessageSent } from '@realtime/application/handle-message-sent.js';
import { handleReactionAdded } from '@realtime/application/handle-reaction-added.js';
import type {
  ConnectionPoster,
  ConnectionRepository,
  EventStore,
  MembershipRepository,
  MessageRepository,
  ReactionRepository,
} from '@realtime/application/ports.js';
import { parseEventBody } from './translate.js';

export interface RealtimeDeps {
  readonly events: EventStore;
  readonly messages: MessageRepository;
  readonly reactions: ReactionRepository;
  readonly memberships: MembershipRepository;
  readonly connections: ConnectionRepository;
  readonly poster: ConnectionPoster;
}

/**
 * One SQS record, start to finish: parse, then act. Two event types this
 * consumer cares about now (release #7 added `ReactionAdded` — it used to be
 * ignored, see `translate.ts`); anything else parses as `'ignored'`.
 * Returning a `Result` rather than throwing is what lets the entrypoint
 * (`entrypoints/sqs/main.ts`) turn a failure into one `batchItemFailures`
 * entry without the rest of the batch being affected.
 */
export async function processRecord(deps: RealtimeDeps, body: string): Promise<Result<void, AppError>> {
  const parsed = parseEventBody(body);
  if (!parsed.ok) return parsed;
  if (parsed.value === 'ignored') return { ok: true, value: undefined };

  if (parsed.value.type === 'ReactionAdded') return handleReactionAdded(deps, parsed.value);
  return handleMessageSent(deps, parsed.value);
}
