import { err, forbidden, invalid, notFound, type AppError, type Clock, type Result } from '@ott/kernel';
import { isDeleted as isConversationDeleted } from '@chat/domain/conversation.js';
import { isDeleted, isRetracted, type Message } from '@chat/domain/message.js';
import { isSystemKind } from '@chat/domain/message-kind.js';
import { publishMessageRetracted } from './publish-message-sent.js';
import type { ConversationRepository, EventPublisher, MessageRepository } from './ports.js';

/**
 * Who is asking. The two callers want different things and are allowed
 * different things, and making that a union rather than an `isService: boolean`
 * means the type system carries the difference: a service caller has no
 * `userId` to check ownership against, and a user caller has no reason to
 * record.
 */
export type Retractor =
  /** FR-5.6 — a user withdrawing their own message. Owes no reason. */
  | { readonly kind: 'user'; readonly userId: string }
  /** FR-7.2 — moderation withdrawing a violating one. Always says why. */
  | { readonly kind: 'service'; readonly reason: string };

export interface RetractMessageInput {
  readonly conversationId: string;
  readonly messageId: string;
  readonly by: Retractor;
}

/**
 * FR-5.6 (retract your own message) and FR-7.2 (moderation retracts a
 * violating one) are the same write with different permission, so they are one
 * use case rather than two that would drift.
 *
 * **A user may retract only their own message.** Not the group owner's
 * privilege, not an admin's — FR-5.6 says "your own", and moderation is the
 * only thing that reaches past that, which is exactly why it has to
 * authenticate as a service rather than as a person (D-115).
 *
 * The message stays. `retracted_at` is set and the body stops being returned;
 * the row keeps its `seq`, because history is ordered by `seq` and a hole in
 * it is indistinguishable, from the client's side, from a message that failed
 * to arrive.
 *
 * Published as `MessageRetracted` after the write (BUG-009), so a recipient's
 * screen drops the text live. Only a retraction that **happened** is published:
 * the idempotent early return above announces nothing.
 */
export const retractMessage = async (
  ports: {
    conversations: ConversationRepository;
    messages: MessageRepository;
    events?: EventPublisher | undefined;
    clock: Clock;
  },
  input: RetractMessageInput,
): Promise<Result<Message, AppError>> => {
  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isConversationDeleted(conversation.value)) return err(notFound('conversation'));

  const message = await ports.messages.findById(input.messageId);
  if (!message.ok) return message;
  if (isDeleted(message.value)) return err(notFound('message'));

  // Checked rather than assumed from the URL: `:id` and `:messageId` are two
  // independent path parameters, and nothing stops a caller pairing a message
  // with a conversation it does not belong to. Without this, a member of one
  // conversation could name any message id in the system and have its sender
  // checked against their own — which for their *own* messages would pass.
  if (message.value.conversationId !== input.conversationId) return err(notFound('message'));

  // D-121: a system message is the group's history, not something its actor
  // said, so nobody retracts it — not the actor, not moderation.
  if (isSystemKind(message.value.kind)) return err(invalid('a system message cannot be retracted'));

  if (input.by.kind === 'user' && message.value.senderId !== input.by.userId) {
    return err(forbidden('only the sender may retract a message'));
  }

  // Idempotent, and deliberately before the write rather than relying on the
  // repository: a second retraction must not overwrite the first one's reason.
  // Moderation's queue delivers at least once, so this is a normal path, not
  // an edge case.
  if (isRetracted(message.value)) return message;

  const retractedBy = input.by.kind === 'user' ? input.by.userId : null;
  const reason = input.by.kind === 'service' ? input.by.reason : null;

  const retracted = await ports.messages.retract(input.messageId, retractedBy, reason, ports.clock.now());
  if (!retracted.ok) return retracted;

  // BUG-009: tell every open client now, not at their next reload. Best-effort
  // and awaited, as `editMessage`: the retraction is committed, and an offline
  // client converges through `/sync` (`changed_seq`) regardless.
  await publishMessageRetracted(ports.events, ports.clock, retracted.value);

  return retracted;
};
