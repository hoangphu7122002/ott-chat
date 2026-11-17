import { ok, type AppError, type Clock, type Result } from '@ott/kernel';
import type { Message } from '@chat/domain/message.js';
import type { SystemEvent } from '@chat/domain/system-event.js';
import { publishMessageSent } from './publish-message-sent.js';
import type { EventPublisher, GroupStores, OutboxRelayTrigger, TransactionRunner } from './ports.js';
import { wakeOutboxRelay } from './wake-outbox-relay.js';

/** What a group admin use case needs to change a group and say so (D-121). */
export interface GroupChangePorts {
  readonly transaction: TransactionRunner;
  readonly events?: EventPublisher | undefined;
  /** D-145 — woken after a change that wrote the conversation's outbox event. Absent: nothing to wake. */
  readonly outboxRelay?: OutboxRelayTrigger | undefined;
  readonly clock: Clock;
}

/**
 * The outcome of one group change, decided inside the transaction. `event`
 * is `null` when nothing changed (re-adding someone already in the group),
 * and then no system message is written: history records changes, not
 * requests.
 */
export interface GroupChange<T> {
  readonly value: T;
  readonly conversationId: string;
  readonly event: SystemEvent | null;
  /**
   * D-145 — the change updated the `conversations` row itself (created it,
   * renamed it, changed its avatar or owner), so a `ConversationChanged` event
   * is now waiting in the outbox. Membership-only changes leave it unset: the
   * trigger fires on that table alone, and there is nothing to wake.
   */
  readonly conversationChanged?: boolean;
}

/**
 * D-121 — run a group change and its system message **in one transaction**,
 * then publish that message as `MessageSent` like any other.
 *
 * **The system message is the last write in the transaction**, and that is
 * the `joinedAtSeq` rule (FR-2.3): a member added by this change got a
 * `joinedAtSeq` at or below the head *before* this insert, `seq` is one
 * identity counter that only moves forward, so the system message's `seq` is
 * strictly greater than the new member's floor — they see the line that says
 * they were added. `createGroup`'s founders get floor 0 (the conversation has
 * no messages yet) for the same reason. Writing the message *first* would
 * break this: the `set_joined_at_seq` trigger resolves a 0 floor to the
 * conversation's current `last_message_seq`, which would then be this very
 * message, hidden from the people it is about.
 *
 * Published only after `run` has committed, never inside it: a consumer that
 * reads the row back (`realtime`) must find it, and an event about a change
 * that then rolled back would announce something that never happened.
 */
export async function commitGroupChange<T>(
  ports: GroupChangePorts,
  change: (stores: GroupStores, now: Date) => Promise<Result<GroupChange<T>, AppError>>,
): Promise<Result<T, AppError>> {
  const now = ports.clock.now();

  const committed = await ports.transaction.run<{
    value: T;
    message: Message | null;
    conversationChanged: boolean;
  }>(async (stores) => {
    const changed = await change(stores, now);
    if (!changed.ok) return changed;

    const { event, conversationId, value } = changed.value;
    const conversationChanged = changed.value.conversationChanged === true;
    if (event === null) return ok({ value, message: null, conversationChanged });

    const message = await stores.messages.appendSystem(conversationId, event, now);
    if (!message.ok) return message;
    return ok({ value, message: message.value, conversationChanged });
  });
  if (!committed.ok) return committed;

  // D-145 — after the commit, never inside it: the relay reads what is committed.
  if (committed.value.conversationChanged) await wakeOutboxRelay(ports.outboxRelay);

  if (committed.value.message !== null) {
    await publishMessageSent(ports.events, ports.clock, committed.value.message);
  }
  return ok(committed.value.value);
}
