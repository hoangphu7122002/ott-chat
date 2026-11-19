import {
  err,
  forbidden,
  invalid,
  notFound,
  ok,
  uuidv7,
  type AppError,
  type Clock,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { isDeleted as isMessageDeleted } from '@chat/domain/message.js';
import { isSystemKind } from '@chat/domain/message-kind.js';
import { createReactionCode } from '@chat/domain/reaction-code.js';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type {
  BlockChecker,
  ConversationRepository,
  EventPublisher,
  MembershipRepository,
  MessageRepository,
  ReactionRepository,
} from './ports.js';
import { refuseAcrossBlock } from './refuse-across-block.js';
import { ChatRate, takeRate } from './rate-rules.js';

export interface SetReactionInput {
  readonly conversationId: string;
  readonly messageId: string;
  readonly callerId: string;
  readonly code: string;
}

/**
 * FR-5.5: set the caller's reaction on a message. **PUT semantics** —
 * `(message_id, user_id)` is `chat.reactions`'s primary key, so a second tap
 * replaces the first rather than adding a row (D-105); `ReactionRepository.set`
 * carries that as one upsert, never a read-then-write.
 *
 * Authorisation mirrors `sendMessage`: a removed (or never) member is refused,
 * read from chat's own membership table (AGENTS rule 12). The message itself
 * must exist, be undeleted, and belong to the conversation in the route —
 * reacting to someone else's message via a mismatched `:id` is refused rather
 * than silently reacting to the wrong row.
 *
 * **`events` is optional and best-effort**, same contract and same reasoning
 * as `sendMessage`'s: by the time `publish` runs, the reaction is already
 * committed, so a broken bus must never turn a successful write into a
 * failed `Result` (`ports.ts`'s `EventPublisher` docstring).
 */
export const setReaction = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    messages: MessageRepository;
    reactions: ReactionRepository;
    events?: EventPublisher | undefined;
    /** BUG-012, D-120 — a reaction across a block is refused like a send. Absent fails closed for a direct conversation. */
    blocks?: BlockChecker | undefined;
    /** E06 — per-user reaction limit. Absent: unlimited. */
    limiter?: RateLimiter | undefined;
    clock: Clock;
  },
  input: SetReactionInput,
): Promise<Result<void, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.react, input.callerId);
  if (!limited.ok) return limited;

  const membership = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  if (membership.value === null || isMembershipDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  const blocked = await refuseAcrossBlock(ports.blocks, conversation.value, input.callerId);
  if (!blocked.ok) return blocked;

  const code = createReactionCode(input.code);
  if (!code.ok) return code;

  const message = await ports.messages.findById(input.messageId);
  if (!message.ok) return message;
  // `findById` answers NotFound for a row that is not there; soft-delete it
  // deliberately does not filter, so the "gone" decision stays here.
  if (isMessageDeleted(message.value) || message.value.conversationId !== input.conversationId) {
    return err(notFound('message'));
  }

  // D-121: a group change is not a message anyone sent, so nothing to react to.
  if (isSystemKind(message.value.kind)) return err(invalid('a system message cannot be reacted to'));

  const now = ports.clock.now();
  const set = await ports.reactions.set(input.messageId, input.callerId, code.value.value, now);
  if (!set.ok) return set;

  const { events } = ports;
  if (events !== undefined) {
    const event: ChatEvent = {
      type: 'ReactionAdded',
      eventId: uuidv7(),
      occurredAt: now.toISOString(),
      messageId: input.messageId,
      conversationId: input.conversationId,
      reactorId: input.callerId,
      recipientId: message.value.senderId,
      reaction: code.value.value,
    };
    await events.publish(event).catch(() => {
      // Same guard `sendMessage` uses: the port's own contract already says a
      // failed publish must never reach this function's `Result` — this
      // covers the adapter throwing outright rather than returning a failed
      // one.
    });
  }

  return ok(undefined);
};
