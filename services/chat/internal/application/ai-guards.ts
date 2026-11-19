import {
  appError,
  err,
  ErrorCode,
  forbidden,
  invalid,
  notFound,
  ok,
  type AppError,
  type Result,
} from '@ott/kernel';
import { isDeleted as isMembershipDeleted, type Membership } from '@chat/domain/membership.js';
import { isDeleted, isRetracted, type Message } from '@chat/domain/message.js';
import type { MembershipRepository, MessageRepository } from './ports.js';

export type PerMessageAiOperation = 'translate' | 'ask';

const GUARD_MESSAGES: Readonly<
  Record<
    PerMessageAiOperation,
    { readonly preJoin: string; readonly retracted: string; readonly nonText: string }
  >
> = {
  translate: {
    preJoin: 'cannot translate messages sent before you joined',
    retracted: 'retracted messages cannot be translated',
    nonText: 'only text messages can be translated',
  },
  ask: {
    preJoin: 'cannot ask AI about messages sent before you joined',
    retracted: 'retracted messages cannot be used to ask AI',
    nonText: 'only text messages can invoke @ottAI',
  },
};

/**
 * Rule 12: verifies caller holds an active membership in `conversationId` using
 * `chat`'s own database before touching messages or delegating to `services/ai`.
 */
export async function requireActiveMembership(
  memberships: MembershipRepository,
  conversationId: string,
  callerId: string,
): Promise<Result<Membership, AppError>> {
  const membershipRes = await memberships.find(conversationId, callerId);
  if (!membershipRes.ok) return membershipRes;
  const membership = membershipRes.value;
  if (membership === null || isMembershipDeleted(membership)) {
    return err(forbidden('not a member of this conversation'));
  }
  return ok(membership);
}

/**
 * Enforces membership, `joinedAtSeq` visibility floor, conversation binding,
 * retraction (`409 Conflict`), and `text` message kind in one shared path.
 */
export async function authorizeTextMessageForAi(
  ports: { readonly memberships: MembershipRepository; readonly messages: MessageRepository },
  input: { readonly conversationId: string; readonly messageId: string; readonly callerId: string },
  operation: PerMessageAiOperation,
): Promise<Result<{ readonly membership: Membership; readonly message: Message }, AppError>> {
  const membershipRes = await requireActiveMembership(
    ports.memberships,
    input.conversationId,
    input.callerId,
  );
  if (!membershipRes.ok) return membershipRes;
  const membership = membershipRes.value;

  const messageRes = await ports.messages.findById(input.messageId);
  if (!messageRes.ok) return messageRes;
  const message = messageRes.value;

  if (isDeleted(message) || message.conversationId !== input.conversationId) {
    return err(notFound('message'));
  }

  const copy = GUARD_MESSAGES[operation];
  if (message.seq <= membership.joinedAtSeq) {
    return err(forbidden(copy.preJoin));
  }
  if (isRetracted(message)) {
    return err(appError(ErrorCode.Conflict, copy.retracted));
  }
  if (message.kind.value !== 'text') {
    return err(invalid(copy.nonText));
  }

  return ok({ membership, message });
}
