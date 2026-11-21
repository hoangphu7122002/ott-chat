import type { AppError, Result } from '@ott/kernel';
import {
  handleAccountDeleted,
  type HandleAccountDeletedPorts,
} from '@notification/application/handle-account-deleted.js';
import { handleMessageSent } from '@notification/application/handle-message-sent.js';
import { handleReactionAdded } from '@notification/application/handle-reaction-added.js';
import { sendMessagePush, type SendMessagePushPorts } from '@notification/application/send-message-push.js';
import type { Clock, EventStore, NotificationRepository } from '@notification/application/ports.js';
import { parseEventBody } from './translate.js';

export interface NotificationDeps {
  readonly events: EventStore;
  readonly notifications: NotificationRepository;
  readonly clock: Clock;
  /** D-147 — erasing an account's notifications and reporting it. */
  readonly deletion: HandleAccountDeletedPorts;
  /** D-189 — the phone-notification channel of `MessageSent`. */
  readonly push: SendMessagePushPorts;
}

/**
 * One SQS record, start to finish: parse, then dispatch by `type`. Returning
 * a `Result` rather than throwing is what lets the entrypoint (`entrypoints/sqs/main.ts`)
 * turn a failure into one `batchItemFailures` entry without the rest of the
 * batch being affected. `attempt` is SQS's `ApproximateReceiveCount` (D-147).
 */
export async function processRecord(
  deps: NotificationDeps,
  body: string,
  attempt = 1,
): Promise<Result<void, AppError>> {
  const parsed = parseEventBody(body);
  if (!parsed.ok) return parsed;
  if (parsed.value === 'ignored') return { ok: true, value: undefined };

  const event = parsed.value;
  if (event.type === 'MessageSent') {
    // Two independent channels of one event, each idempotent under its own key (D-56, D-189).
    // Both always run, so a failure of one never leaves the other undone; the first failure is
    // the record's, and SQS retries both (each skips what it already finished).
    const inApp = await handleMessageSent(deps, event);
    const push = await sendMessagePush(deps.push, event);
    return inApp.ok ? push : inApp;
  }
  if (event.type === 'ReactionAdded') return handleReactionAdded(deps, event);
  if (event.type === 'AccountDeleted') return handleAccountDeleted(deps.deletion, event, attempt);

  // Everything else is acknowledged and ignored — `ReactionRemoved` in
  // particular. FR-8.2 is "notify when someone reacts to your message";
  // taking a reaction back is the opposite, and until release #8 gave it its
  // own event type this branch did not exist: a removal arrived as a
  // `ReactionAdded` with an empty code and sent the owner a notification
  // saying the opposite of what happened.
  //
  // Written as an explicit check rather than a trailing `return
  // handleReactionAdded(...)`, which is what silently made "anything that is
  // not MessageSent" mean "a reaction".
  return { ok: true, value: undefined };
}
