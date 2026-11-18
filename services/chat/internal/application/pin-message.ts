import { err, forbidden, invalid, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted as isConversationDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { isDeleted, isRetracted } from '@chat/domain/message.js';
import type { Message } from '@chat/domain/message.js';
import { isSystemKind } from '@chat/domain/message-kind.js';
import { commitGroupChange, type GroupChangePorts } from './commit-group-change.js';
import { refuseAcrossBlock } from './refuse-across-block.js';
import type {
  BlockChecker,
  ConversationRepository,
  MembershipRepository,
  MessageRepository,
} from './ports.js';

export interface PinMessageInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly messageId: string;
}

export type UnpinMessageInput = Omit<PinMessageInput, 'messageId'>;

export type PinPorts = GroupChangePorts & { readonly blocks?: BlockChecker | undefined };

/**
 * Pin a message at the top of a conversation.
 *
 * **Who may pin: any current member, in a group or a direct conversation.**
 * Not the owner only. A pin is a shared bookmark, not moderation — it hides
 * nothing and deletes nothing — and in a direct conversation there is no owner
 * to ask. The cost of that openness is bounded by two other rules: **one pin
 * per conversation** (pinning another replaces it, so nobody can bury the
 * thread in pins), and **every change is a visible line** (`message_pinned` /
 * `message_unpinned`, D-121), so a member who pins and unpins in a loop is
 * seen doing it.
 *
 * Only a message the caller can see (FR-2.3) and that is still standing: not
 * retracted, not deleted, not a system line.
 *
 * The line is the last write of the transaction and carries the id of what was
 * pinned, so every client that receives it — through the socket, history or
 * `/sync` — knows to re-read the pin. That is the whole live-update mechanism.
 */
export const pinMessage = async (ports: PinPorts, input: PinMessageInput): Promise<Result<void, AppError>> =>
  commitGroupChange(ports, async (stores) => {
    const conversation = await stores.conversations.findById(input.conversationId);
    if (!conversation.ok) return conversation;
    if (isConversationDeleted(conversation.value)) return err(notFound('conversation'));

    const member = await stores.memberships.find(input.conversationId, input.callerId);
    if (!member.ok) return member;
    if (member.value === null || isMembershipDeleted(member.value)) {
      return err(forbidden('not a member of this conversation'));
    }

    const blocked = await refuseAcrossBlock(
      stores.blocks ?? ports.blocks,
      conversation.value,
      input.callerId,
    );
    if (!blocked.ok) return blocked;

    const found = await stores.messages.findById(input.messageId);
    if (!found.ok) return found;
    const message = found.value;
    if (message.conversationId !== input.conversationId) return err(notFound('message'));
    if (isDeleted(message) || message.seq <= member.value.joinedAtSeq) return err(notFound('message'));
    if (isRetracted(message)) return err(invalid('a retracted message cannot be pinned'));
    if (isSystemKind(message.kind)) return err(invalid('a system message cannot be pinned'));

    // Pinning what is already pinned changes nothing, so it says nothing: history records changes, not requests.
    if (conversation.value.pinnedMessageId === message.id) {
      return ok({ value: undefined, conversationId: input.conversationId, event: null });
    }

    const pinned = await stores.conversations.setPinnedMessage(input.conversationId, message.id);
    if (!pinned.ok) return pinned;

    return ok({
      value: undefined,
      conversationId: input.conversationId,
      event: { type: 'message_pinned', actorId: input.callerId, messageId: message.id },
    });
  });

/** Remove the pin. Any current member may, for the reason `pinMessage` gives. Nothing pinned: no change, no line. */
export const unpinMessage = async (
  ports: PinPorts,
  input: UnpinMessageInput,
): Promise<Result<void, AppError>> =>
  commitGroupChange(ports, async (stores) => {
    const conversation = await stores.conversations.findById(input.conversationId);
    if (!conversation.ok) return conversation;
    if (isConversationDeleted(conversation.value)) return err(notFound('conversation'));

    const member = await stores.memberships.find(input.conversationId, input.callerId);
    if (!member.ok) return member;
    if (member.value === null || isMembershipDeleted(member.value)) {
      return err(forbidden('not a member of this conversation'));
    }

    const blocked = await refuseAcrossBlock(
      stores.blocks ?? ports.blocks,
      conversation.value,
      input.callerId,
    );
    if (!blocked.ok) return blocked;

    if ((conversation.value.pinnedMessageId ?? null) === null) {
      return ok({ value: undefined, conversationId: input.conversationId, event: null });
    }

    const cleared = await stores.conversations.setPinnedMessage(input.conversationId, null);
    if (!cleared.ok) return cleared;

    return ok({
      value: undefined,
      conversationId: input.conversationId,
      event: { type: 'message_unpinned', actorId: input.callerId },
    });
  });

/**
 * The message pinned in a conversation, as the caller may see it, or `null`.
 *
 * `null` for each of: nothing pinned; the pinned message was retracted or
 * deleted since (a pin must not keep displaying withdrawn content); or it sits
 * at or below the caller's `joinedAtSeq` — a member who joined after the pin
 * sees no bar for a message they cannot open (FR-2.3).
 */
export const getPinnedMessage = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    messages: MessageRepository;
  },
  input: { readonly conversationId: string; readonly callerId: string },
): Promise<Result<Message | null, AppError>> => {
  const member = await ports.memberships.find(input.conversationId, input.callerId);
  if (!member.ok) return member;
  if (member.value === null || isMembershipDeleted(member.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isConversationDeleted(conversation.value)) return err(notFound('conversation'));

  const pinnedId = conversation.value.pinnedMessageId ?? null;
  if (pinnedId === null) return ok(null);

  const found = await ports.messages.findById(pinnedId);
  if (!found.ok) return found.error.code === 'NOT_FOUND' ? ok(null) : found;
  const message = found.value;
  if (message.conversationId !== input.conversationId) return ok(null);
  if (isDeleted(message) || isRetracted(message) || message.seq <= member.value.joinedAtSeq) return ok(null);
  return ok(message);
};
