import type { AppError, Clock, Result } from '@ott/kernel';
import { handleDeliveredAdvanced } from '@realtime/application/handle-delivered-advanced.js';
import { handleMessageEdited } from '@realtime/application/handle-message-edited.js';
import { handleMessageRetracted } from '@realtime/application/handle-message-retracted.js';
import { handleMessageSent } from '@realtime/application/handle-message-sent.js';
import { handlePollChanged } from '@realtime/application/handle-poll-changed.js';
import { handlePresenceChanged } from '@realtime/application/handle-presence-changed.js';
import { handleReadAdvanced } from '@realtime/application/handle-read-advanced.js';
import { handleReactionChanged } from '@realtime/application/handle-reaction-changed.js';
import type {
  ConnectionPoster,
  ConnectionRepository,
  EventStore,
  OnlineConnectionsSource,
  PresenceConnections,
  Sleeper,
} from '@realtime/application/ports.js';
import { parseEventBody } from './translate.js';

/** What `PresenceChanged` needs beyond the other events (FR-3.10, D-181): see `handle-presence-changed.ts`. */
export interface PresenceDeps {
  readonly connections: PresenceConnections;
  readonly online: OnlineConnectionsSource;
  readonly clock: Clock;
  readonly sleeper: Sleeper;
}

export interface RealtimeDeps {
  readonly events: EventStore;
  readonly connections: ConnectionRepository;
  readonly poster: ConnectionPoster;
  /**
   * Optional at this seam like `ChatDeps.events`: an environment not given it acknowledges a
   * `PresenceChanged` and sends nothing, which is what it did before FR-3.10 existed.
   */
  readonly presence?: PresenceDeps;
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

  // FR-3.10, D-181 — a friend came online or went offline.
  if (parsed.value.type === 'PresenceChanged') {
    if (deps.presence === undefined) return { ok: true, value: undefined };
    return handlePresenceChanged(
      {
        connections: deps.connections,
        poster: deps.poster,
        presence: deps.presence.connections,
        online: deps.presence.online,
        clock: deps.presence.clock,
        sleeper: deps.presence.sleeper,
      },
      parsed.value,
    );
  }

  // Both directions land here: the event carries the message's whole reaction
  // list, so "added" and "removed" are the same job for this consumer
  // (contract/events/reaction-removed.ts).
  if (parsed.value.type === 'ReactionAdded' || parsed.value.type === 'ReactionRemoved') {
    return handleReactionChanged(deps, parsed.value);
  }
  // FR-5.17 — a vote or a close reaches open sockets as a `poll` frame with the whole tally.
  if (parsed.value.type === 'PollChanged') return handlePollChanged(deps, parsed.value);
  if (parsed.value.type === 'ReadAdvanced') return handleReadAdvanced(deps, parsed.value);
  // FR-3.7, D-165 — the second tick.
  if (parsed.value.type === 'DeliveredAdvanced') return handleDeliveredAdvanced(deps, parsed.value);
  // FR-5.12 — an edit reaches open sockets as the same `message` frame a send does.
  if (parsed.value.type === 'MessageEdited') return handleMessageEdited(deps, parsed.value);
  // BUG-009 — a retraction reaches open sockets the same way.
  if (parsed.value.type === 'MessageRetracted') return handleMessageRetracted(deps, parsed.value);
  return handleMessageSent(deps, parsed.value);
}
