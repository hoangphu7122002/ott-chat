import { err, forbidden, notFound, ok, uuidv7, type AppError, type Clock, type Result } from '@ott/kernel';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { isDeleted as isMessageDeleted } from '@chat/domain/message.js';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { EventPublisher, MembershipRepository, MessageRepository, ReactionRepository } from './ports.js';

export interface RemoveReactionInput {
  readonly conversationId: string;
  readonly messageId: string;
  readonly callerId: string;
}

/**
 * FR-5.5: remove the caller's own reaction. **Idempotent** — removing a
 * reaction that never existed, or removing twice, both answer `ok`
 * (`ReactionRepository.remove`'s own contract, `ports.ts`): a client that
 * retries a `DELETE` must never see an error for "already gone".
 *
 * Publishes `ReactionRemoved`. This used to publish a `ReactionAdded` with
 * `reaction: ''`, which was right for `realtime` — it rebroadcasts the whole
 * summary and never reads the code — and wrong for the two consumers that do
 * read it: `analytics` counted removals as reactions, and `notification` told
 * the message's owner someone had reacted when they had un-reacted. See
 * `contract/events/reaction-removed.ts` for the whole of it.
 */
export const removeReaction = async (
  ports: {
    memberships: MembershipRepository;
    messages: MessageRepository;
    reactions: ReactionRepository;
    events?: EventPublisher | undefined;
    clock: Clock;
  },
  input: RemoveReactionInput,
): Promise<Result<void, AppError>> => {
  const membership = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  if (membership.value === null || isMembershipDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const message = await ports.messages.findById(input.messageId);
  if (!message.ok) return message;
  // `findById` answers NotFound for a row that is not there; soft-delete it
  // deliberately does not filter, so the "gone" decision stays here.
  if (isMessageDeleted(message.value) || message.value.conversationId !== input.conversationId) {
    return err(notFound('message'));
  }

  const now = ports.clock.now();
  const removed = await ports.reactions.remove(input.messageId, input.callerId);
  if (!removed.ok) return removed;

  const { events } = ports;
  if (events !== undefined) {
    const event: ChatEvent = {
      type: 'ReactionRemoved',
      eventId: uuidv7(),
      occurredAt: now.toISOString(),
      messageId: input.messageId,
      conversationId: input.conversationId,
      reactorId: input.callerId,
      recipientId: message.value.senderId,
    };
    await events.publish(event).catch(() => {
      // Best-effort, same guard as `setReaction`/`sendMessage`.
    });
  }

  return ok(undefined);
};
